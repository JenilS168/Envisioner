"""Shared tensor layout. All lengths are input pixels, angles clockwise in image space."""
FURNITURE=("bed","sofa","armchair","chair","table","coffee_table","wardrobe","kitchen_counter",
           "kitchen_island","stove","fridge","sink","toilet","bathtub","shower","desk","washer_dryer")
DOORS=("swing","double","sliding","pocket","bifold","passage")
WINDOWS=("window_single","window_multi","window_bay")
STAIRS=("straight","l_shape","u_shape","spiral")
CLASSES=FURNITURE+DOORS+WINDOWS+STAIRS
ROOMS=("outside","inside","bedroom","living","bath","kitchen","hall")
# Dense geometry: center, cos2, sin2, thickness, L/T/X/end, rooms, boundary, door, window
STRUCT=18
# Peak, center dx/dy, local log w/h, cos/sin, normalized tail and tip, down, break, classes
OBJECT=13+len(CLASSES)
STRIDE=4
