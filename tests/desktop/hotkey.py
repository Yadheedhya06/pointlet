"""Exercise a registered accelerator only. Never prompt for or change permissions."""
import ctypes as c
import sys
cg = c.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
if not cg.CGPreflightPostEventAccess():
    raise SystemExit('No OS automation permission for synthetic key events')
cg.CGEventCreateKeyboardEvent.restype = c.c_void_p
cg.CGEventCreateKeyboardEvent.argtypes = [c.c_void_p, c.c_uint16, c.c_bool]
cg.CGEventSetFlags.argtypes = [c.c_void_p, c.c_uint64]
cg.CGEventPost.argtypes = [c.c_uint32, c.c_void_p]
key, flags = {'arm':(49,(1<<17)|(1<<18)), 'zoom':(24,1<<20), 'reset':(29,1<<20)}[sys.argv[1] if len(sys.argv)>1 else 'arm']
for down in [True,False]:
    event = cg.CGEventCreateKeyboardEvent(None,key,down)
    # macOS can carry synthetic modifiers into the next session event.
    cg.CGEventSetFlags(event,flags if down else 0)
    cg.CGEventPost(0,event)
