import AppKit
import CoreGraphics
let args=CommandLine.arguments
let pid=pid_t(args[1])!
let expectedBundle = args.last=="--temporary-chrome" ? "com.google.Chrome" : "test.pointlet.nativefixture"
guard let app=NSRunningApplication(processIdentifier:pid),app.bundleIdentifier==expectedBundle,app.isActive else{print("not active");exit(1)}
let pt=CGPoint(x:Double(args[2])!,y:Double(args[3])!),end=CGPoint(x:Double(args[4])!,y:Double(args[5])!)
let windows=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as! [[String:Any]]
let first=windows.first{w in
 guard let b=w[kCGWindowBounds as String] as? NSDictionary,let box=CGRect(dictionaryRepresentation:b),w[kCGWindowLayer as String] as? Int==0 else{return false}
 return box.contains(pt)
}
guard first?[kCGWindowOwnerPID as String] as? pid_t==pid else{print("wrong window");exit(2)}
let source=CGEventSource(stateID:.hidSystemState)
let restore=CGEvent(source:nil)!.location
func mouse(_ type:CGEventType,_ point:CGPoint){
 let e=CGEvent(mouseEventSource:source,mouseType:type,mouseCursorPosition:point,mouseButton:.left)!
 e.flags = []
 e.post(tap:.cghidEventTap)
 usleep(50000)
}
func key(_ down:Bool){
 let e=CGEvent(keyboardEventSource:source,virtualKey:1,keyDown:down)!
 e.flags = []
 e.post(tap:.cghidEventTap)
 usleep(40000)
}
mouse(.mouseMoved,pt)
guard app.isActive else{exit(3)}
key(true)
if app.isActive{
 mouse(.leftMouseDown,pt)
 mouse(.leftMouseDragged,end)
 mouse(.leftMouseUp,end)
}
key(false)
mouse(.mouseMoved,restore)
