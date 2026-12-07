import { build, preview } from 'vite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const img = 'data:image/png;base64,' + readFileSync('ml/regression/style_review/plan4.png').toString('base64');
await build({build:{outDir:join(tmpdir(),'envisioner-preview-layout'),emptyOutDir:false},plugins:[{
  name:'review-layout-fixture',enforce:'pre',
  transform(code,id) {
    if (id.endsWith('/AiConvertModal.jsx')) return code+'\nexport { ReviewStep };';
    if (!id.endsWith('/src/main.jsx')) return;
    return `import React from 'react';import {createRoot} from 'react-dom/client';
      import './index.css';import {ReviewStep} from './components/AiConvertModal.jsx';
      const items=Array.from({length:24},(_,i)=>({id:'item'+i,type:'bed',x:0,y:0,needsReview:true,excluded:true,
        sourceBox:{x:29,y:43,width:53,height:44}}));
      createRoot(document.querySelector('#root')).render(<div className="ai-modal-backdrop"><div className="ai-modal glass">
        <div className="ai-modal-header">Review</div><div className="ai-modal-body"><ReviewStep
        reviewWalls={[]} reviewOpenings={[]} reviewFurniture={items} reviewRooms={[]}
        imagePreview=${JSON.stringify(img)} /></div><div className="ai-modal-footer">Confirm</div></div></div>);
      const check=setInterval(()=>{const img=document.querySelector('.ai-source-preview img');
        const button=document.querySelector('.ai-symbol-row button');
        if(!img?.naturalWidth||!button)return;clearInterval(check);button.click();
        setTimeout(()=>{const h=Math.round(img.getBoundingClientRect().height);
          const canvas=document.querySelector('.ai-review-canvas-wrap').getBoundingClientRect().height;
          const list=document.querySelector('.ai-inspector fieldset');const rect=document.querySelector('.ai-source-preview rect');
          const passed=h>175 && canvas>150 && list.scrollHeight>list.clientHeight && rect?.getAttribute('x')==='29'
            && !document.querySelector('.ai-symbol-row input').checked;
          document.body.setAttribute('data-layout-result',JSON.stringify({passed,h,canvas,width:innerWidth}));},120);
      },80);`;
  }
}]});

if (process.argv[2]) {
  const app = await preview({build:{outDir:join(tmpdir(),'envisioner-preview-layout')},
    preview:{host:'127.0.0.1',port:0,open:false}});
  try {
    for (const [w,h] of [[1100,768],[420,800]]) {
      const profile = await mkdtemp(join(tmpdir(),'envisioner-edge-'));
      const {stdout} = await promisify(execFile)(process.argv[2],['--headless','--disable-gpu',
        '--no-first-run','--user-data-dir='+profile,'--window-size='+w+','+h,'--virtual-time-budget=3500',
        '--dump-dom',app.resolvedUrls.local[0]],{windowsHide:true,maxBuffer:3_000_000,timeout:30000});
      const result = stdout.match(/data-layout-result="([^"]+)"/)?.[1];
      assert.ok(result,'Preview fixture did not finish');
      const sizes = JSON.parse(result.replaceAll('&quot;','"'));
      assert.ok(sizes.passed,JSON.stringify(sizes));
      console.log(sizes);
    }
  } finally {await app.close();}
}
