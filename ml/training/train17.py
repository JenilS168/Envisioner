"""Train one multi-task encoder and export CPU ONNX with no inherited weights."""
import json,math,sys,time
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from pages17 import ROOT,ML,digest,SPLITS
from v17_contract import CLASSES,STRUCT,OBJECT,STAIRS

def conv(a,b,s=1,k=3):
    return nn.Sequential(nn.Conv2d(a,b,k,s,k//2,bias=False),nn.BatchNorm2d(b),nn.SiLU())

class Fields(nn.Module):
    def __init__(self):
        super().__init__()
        self.ink=nn.Sequential(nn.PixelUnshuffle(2),conv(4,16,2),conv(16,24),conv(24,24))
        self.form=nn.Sequential(conv(24,40,2),conv(40,40),conv(40,40))
        self.page=nn.Sequential(conv(40,64,2),conv(64,72),conv(72,64),conv(64,48))
        self.up=nn.Sequential(conv(88,48),conv(48,32))
        self.combine=nn.Sequential(conv(56,48),conv(48,48))
        self.geometry=nn.Sequential(conv(48,32),nn.Conv2d(32,STRUCT,1))
        self.instances=nn.Sequential(conv(48,48),nn.Conv2d(48,OBJECT,1))
        nn.init.constant_(self.instances[-1].bias[:1],-5)
        nn.init.constant_(self.geometry[-1].bias[4:8],-4)
    def forward(self,x):
        a=self.ink(x)
        b=self.form(a)
        c=self.page(b)
        d=self.up(torch.cat([b,F.interpolate(c,scale_factor=2)],1))
        z=self.combine(torch.cat([a,F.interpolate(d,scale_factor=2)],1))
        return self.geometry(z),self.instances(z)

def focal(logits,truth):
    loss=F.binary_cross_entropy_with_logits(logits,truth,reduction="none")
    return (loss*(logits.sigmoid()-truth).square()).sum()/truth.sum().clamp_min(1)

def loss(y,t,objects):
    geo,head=(p.float() for p in y)
    wall,ang,width,node,room,ext,op=t.unbind(1)
    w=wall.float()
    orientation=ang.float()*(2*math.pi/254)
    v=torch.stack((orientation.cos(),orientation.sin(),(width.float()/12).clamp_max(3)),1)
    shape=((geo[:,1:4]-v).abs()*w[:,None]).sum()/w.sum().clamp_min(1)
    nodes=(node[:,None]==torch.arange(1,5,device=t.device)[None,:,None,None]).float()
    ports=(op[:,None]==torch.arange(1,3,device=t.device)[None,:,None,None]).float()
    structure=(2*focal(geo[:,0],w)+.45*shape+focal(geo[:,4:8],nodes)+
               .22*F.cross_entropy(geo[:,8:15],room.long())+.55*focal(geo[:,15],ext.float())+
               1.2*focal(geo[:,16:18],ports))
    n,_,h,b=head.shape
    xy=objects[:,:,1:3]/4
    kind=objects[:,:,0].long()
    valid=(kind>0)&(xy.amin(2)>=0)&(xy.amax(2)<h)
    indices=(xy.long().clamp(0,b-1)*torch.tensor([1,b],device=t.device)).sum(-1)
    logits=head.flatten(2).transpose(1,2).gather(1,indices[:,:,None].expand(-1,-1,OBJECT))
    centers=head.new_zeros(n,h*b).scatter_add_(1,indices,valid.float()).clamp_max_(1)
    detect=focal(head[:,0].flatten(1),centers)
    cls=F.cross_entropy(logits[:,:,13:].transpose(1,2),(kind-1).clamp_min(0),reduction="none")
    reg=torch.cat((logits[:,:,1:3].sigmoid(),logits[:,:,3:7]),2)
    targets=torch.cat((xy-xy.floor(),(objects[:,:,3:5].clamp_min(1)/48).log(),objects[:,:,5:7]),2)
    cost=F.smooth_l1_loss(reg,targets,beta=.12,reduction="none").sum(2)
    stair=valid&(kind>len(CLASSES)-len(STAIRS))
    arrow=(logits[:,:,7:11]-objects[:,:,7:11]).abs().sum(2)
    state=F.binary_cross_entropy_with_logits(logits[:,:,11:13],objects[:,:,11:13],reduction="none").mean(2)
    return structure+detect+((cls+cost)*valid).sum()/valid.sum().clamp_min(1)+(
        (.4*arrow+.2*state)*stair).sum()/stair.sum().clamp_min(2)

def data(split,device,limit=None):
    arrays=[]
    for name in ("images","fields","objects"):
        raw=np.load(ROOT/f"{split}_{name}.npy",mmap_mode="r")
        arrays.append(torch.as_tensor(np.array(raw[:limit]),device=device))
    return arrays

def batch(rows,ids,side,augment=True):
    img,t,objects=(v[ids] for v in rows)
    if side<1024:
        x,y=torch.randint(0,(1024-side)//4+1,(2,)).tolist()
        img=img[:,4*y:4*y+side,4*x:4*x+side]
        t=t[:,:,y:y+side//4,x:x+side//4]
        objects[:,:,1]-=4*x
        objects[:,:,2]-=4*y
    img=img[:,None].float()/255
    img=torch.where(img.mean((2,3),keepdim=True)<.45,img,1-img)
    if augment:
        img=img*torch.empty(len(img),1,1,1,device=img.device).uniform_(.75,1.1)
    return img,t,objects

def checkpoint(adapt):
    return ROOT/("adapted.pt" if adapt else "fields.pt")

def train(smoke=False,adapt=False):
    torch.manual_seed(17017)
    torch.set_num_threads(1)
    dev="cuda" if torch.cuda.is_available() else "cpu"
    net=Fields().to(dev,memory_format=torch.channels_last)
    fit=data("train",dev,12 if smoke else None)
    hold=data("validation",dev,8 if smoke else None)
    if adapt:
        parent=torch.load(checkpoint(False),weights_only=True,map_location="cpu")
        if parent["data"]!=digest(ROOT/"data.json"):raise ValueError("parent corpus")
        net.load_state_dict(parent["state"])
        more=data("adapt",dev,12 if smoke else None)
    opt=torch.optim.AdamW(net.parameters(),lr=.002)
    epochs=10 if adapt else 16
    steps=312
    lr=torch.optim.lr_scheduler.OneCycleLR(opt,.0009 if adapt else .0024,total_steps=steps*epochs,pct_start=.09)
    print(dev,"parameters",sum(t.numel() for t in net.parameters()),flush=True)
    best=float("inf")
    for epoch in range(epochs):
        started=time.monotonic()
        net.train()
        ids=torch.randperm(len(fit[0]),device=dev)
        tracking=[]
        for step in range(steps):
            side=(1024,640,512,1024)[step%4]
            idx=ids[4*step:4*step+4] if side==1024 else torch.randint(len(ids),(8,),device=dev)
            if smoke:idx=ids[:4]
            x,t,o=batch(more if adapt and (step//4+step)%4 else fit,idx,side)
            opt.zero_grad(set_to_none=True)
            with torch.autocast("cuda",dtype=torch.bfloat16,enabled=dev=="cuda"):
                y=net(x)
            value=loss(y,t,o)
            value.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),8,error_if_nonfinite=True)
            opt.step()
            lr.step()
            tracking.append(value.detach())
            if smoke:
                print(side,float(value.detach()),flush=True)
                if step==2:return
        net.eval()
        with torch.no_grad():
            checks=[]
            for idx in torch.arange(len(hold[0]),device=dev).split(4):
                x,t,o=batch(hold,idx,1024,False)
                checks.append(loss(net(x),t,o))
            val=float(torch.stack(checks).mean())
        print(epoch+1,round(float(torch.stack(tracking).mean()),4),round(val,4),
              round(time.monotonic()-started,2),flush=True)
        if val<best:
            best=val
            torch.save(dict(state=net.state_dict(),validation=val,epoch=epoch+1,
                            adapt=digest(ROOT/"adapt.json") if adapt else None,
                            data=digest(ROOT/"data.json")),checkpoint(adapt))

def export(adapt=False):
    import onnxruntime as ort
    torch.set_num_threads(1)
    path=ROOT/"fields.onnx"
    net=Fields().eval()
    bundle=torch.load(checkpoint(adapt),weights_only=True,map_location="cpu")
    if bundle["data"]!=digest(ROOT/"data.json"):raise ValueError("data changed")
    net.load_state_dict(bundle["state"])
    with torch.no_grad():
        torch.onnx.export(net,torch.zeros(1,1,512,512),path,input_names=["ink"],output_names=["geometry","objects"],
                          dynamic_axes={k:{2:k+"_h",3:k+"_w"} for k in ("ink","geometry","objects")},
                          opset_version=17,dynamo=False)
        opts=ort.SessionOptions()
        opts.intra_op_num_threads=1
        sess=ort.InferenceSession(str(path),opts,providers=["CPUExecutionProvider"])
        diffs=[]
        examples=data("validation","cpu",4)
        for side in (512,640,1024):
            x=batch(examples,[1],side,False)[0]
            start=time.monotonic()
            pred=sess.run(None,{"ink":x.numpy()})
            elapsed=time.monotonic()-start
            for a,b in zip(pred,net(x)):
                diffs.append(float(np.abs(a-b.numpy()).max()))
            print(side,elapsed,diffs[-2:])
        if max(diffs)>.002:raise ValueError("ONNX parity")
    (ROOT/"export.json").write_text(json.dumps(dict(sha256=digest(path),data=bundle["data"],
                              adapt=bundle.get("adapt"),weights=digest(checkpoint(adapt)),
                              epoch=bundle["epoch"],validation=bundle["validation"],errors=diffs)))

if __name__=="__main__":
    if "--export" in sys.argv:export("--adapt" in sys.argv)
    else:train("--feasibility_test" in sys.argv,"--adapt" in sys.argv)
