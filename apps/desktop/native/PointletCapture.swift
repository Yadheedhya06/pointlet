// A transient, single-window selection. No keyboard content is stored or sent.
import AppKit
import ApplicationServices
import ScreenCaptureKit
import Vision

let application = NSApplication.shared
application.setActivationPolicy(.accessory)
func send(_ message:[String:Any]){
    guard var data=try? JSONSerialization.data(withJSONObject:message) else{return}
    data.append(10)
    FileHandle.standardOutput.write(data)
}
func status(){
    send(["type":"status","screen":CGPreflightScreenCaptureAccess(),"accessibility":AXIsProcessTrusted()])
}
if CommandLine.arguments.contains("--status"){status();exit(0)}
// Used only when exact metadata is missing after Enter. Never expose raw
// recognized text outside the local discovery workers.
if CommandLine.arguments.contains("--recognize") {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count <= 5_000_000 else { exit(1) }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .fast
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(data: data).perform([request])
    let tokens = (request.results ?? []).prefix(24).compactMap { $0.topCandidates(1).first?.string }
        .joined(separator: " ").lowercased().split { !$0.isLetter }
        .filter { $0.count >= 5 && $0.count <= 32 }.prefix(50)
    send(["tokens": tokens.map { String($0) }])
    exit(0)
}
if CommandLine.arguments.contains("--authorize"){
    if !AXIsProcessTrusted(){
        _=AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String:true] as CFDictionary)
    }
    if !CGPreflightScreenCaptureAccess(){_=CGRequestScreenCaptureAccess()}
    status();exit(0)
}

// Explicit local export only. Draw in points on a native-resolution bitmap.
// Preserve the original selection even when the overlay extends beyond it.
func saveShot(_ source:CGImage, _ size:CGSize, _ destination:URL,
              _ overlay:NSImage?=nil, _ paint:CGRect = .zero, _ selection:CGRect?=nil) throws {
    guard source.width*source.height<=40_000_000,size.width>0,size.height>0,
          let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:source.width,pixelsHigh:source.height,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0) else{throw CocoaError(.fileWriteUnknown)}
    bitmap.size=size
    guard let ctx=NSGraphicsContext(bitmapImageRep:bitmap) else{throw CocoaError(.fileWriteUnknown)}
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current=ctx
    NSImage(cgImage:source,size:size).draw(in:CGRect(origin:.zero,size:size))
    overlay?.draw(in:paint,from:.zero,operation:.sourceOver,fraction:1)
    if let selection {
        let path=NSBezierPath(roundedRect:selection.insetBy(dx:1,dy:1),xRadius:5,yRadius:5)
        NSColor(calibratedRed:0.97,green:0.18,blue:0.53,alpha:1).setStroke()
        path.setLineDash([4,3],count:2,phase:0);path.lineWidth=1.5;path.stroke()
    }
    let label=NSAttributedString(string:"pointlet.com",attributes:[.font:NSFont.systemFont(ofSize:12,weight:.medium),.foregroundColor:NSColor.white])
    let width=ceil(label.size().width)+20
    let badge=CGRect(x:max(0,size.width-width-16),y:max(0,size.height-40),width:width,height:24)
    NSColor(white:0.08,alpha:0.76).setFill()
    NSBezierPath(roundedRect:badge,xRadius:12,yRadius:12).fill()
    label.draw(at:CGPoint(x:badge.minX+10,y:floor(badge.midY-label.size().height/2)))
    NSGraphicsContext.restoreGraphicsState()
    guard let data=bitmap.representation(using:.png,properties:[:]) else{throw CocoaError(.fileWriteUnknown)}
    try data.write(to:destination,options:.withoutOverwriting)
}
if CommandLine.arguments.count == 4 && CommandLine.arguments[1]=="--stamp" {
    let bytes=FileHandle.standardInput.readDataToEndOfFile()
    guard let rep=NSBitmapImageRep(data:bytes),let image=rep.cgImage,let ratio=Double(CommandLine.arguments[3]),ratio>0 else{exit(1)}
    try saveShot(image,CGSize(width:Double(image.width)/ratio,height:Double(image.height)/ratio),URL(fileURLWithPath:CommandLine.arguments[2]))
    exit(0)
}

func attr(_ e:AXUIElement,_ key:String)->CFTypeRef?{
    var value:CFTypeRef?
    guard AXUIElementCopyAttributeValue(e,key as CFString,&value) == .success else{return nil}
    return value
}
func element(_ e:AXUIElement,_ key:String)->AXUIElement?{
    guard let value=attr(e,key), CFGetTypeID(value)==AXUIElementGetTypeID() else{return nil}
    return (value as! AXUIElement)
}
func text(_ e:AXUIElement,_ key:String)->String{attr(e,key) as? String ?? ""}
func bounds(_ e:AXUIElement)->CGRect?{
    guard let a=attr(e,"AXPosition"),let b=attr(e,"AXSize"),
      CFGetTypeID(a)==AXValueGetTypeID(),CFGetTypeID(b)==AXValueGetTypeID() else{return nil}
    var p=CGPoint.zero,s=CGSize.zero
    guard AXValueGetValue(a as! AXValue,.cgPoint,&p),AXValueGetValue(b as! AXValue,.cgSize,&s) else{return nil}
    return CGRect(origin:p,size:s)
}
let browsers=["com.google.Chrome","com.google.Chrome.canary","com.apple.Safari","org.mozilla.firefox","com.brave.Browser","com.microsoft.edgemac","company.thebrowser.Browser","com.operasoftware.Opera","com.kagi.kagimacOS","app.zen-browser.zen","com.openai.atlas"]
func address(_ e:AXUIElement)->String?{
    guard let s=(attr(e,"AXURL") as? URL)?.absoluteString ?? (attr(e,"AXURL") as? String) ?? (attr(e,"AXDocument") as? String),
      var u=URLComponents(string:s),["http","https"].contains(u.scheme),u.host != nil,u.user==nil,u.password==nil else{return nil}
    u.query=nil;u.fragment=nil
    return u.string
}
func pageURL(_ win:AXUIElement,_ hit:AXUIElement?)->String?{
    if let url=address(win){return url}
    var node=hit, url:String?
    for _ in 0..<24 {
        guard let el=node else{break}
        if text(el,"AXRole")=="AXWebArea",let found=address(el){url=found}
        node=element(el,"AXParent")
    }
    if let value=url{return value}
    // Only inspect native toolbar fields, never text inputs inside a page.
    var queue=[win],remaining=110
    while !queue.isEmpty && remaining>0{
        remaining-=1
        let el=queue.removeFirst(),role=text(el,"AXRole")
        if role=="AXWebArea" {if let value=address(el){return value};continue}
        if role=="AXTextField" && (text(el,"AXIdentifier").lowercased().contains("address") || text(el,"AXDescription").lowercased().contains("address")){
            let value=text(el,"AXValue")
            if let u=URLComponents(string:value.contains("://") ? value : "https://"+value),u.host != nil,u.user==nil,u.password==nil {
                var clean=u;clean.query=nil;clean.fragment=nil;return clean.string
            }
        }
        if let children=attr(el,"AXChildren") as? [AXUIElement] {queue.append(contentsOf:children.prefix(24))}
    }
    return nil
}
class Dashes:NSView {
    var review=false
    var selection: CGRect?

    override func draw(_ rect:NSRect){
        NSColor(calibratedRed:0.96,green:0.18,blue:0.53,alpha:0.08).setFill()
        let path=NSBezierPath(roundedRect:(selection ?? bounds).insetBy(dx:1,dy:1),xRadius:5,yRadius:5)
        if review {
            NSColor(calibratedRed:0.97, green:0.18, blue:0.53, alpha:1).setStroke()
        } else {
            path.fill()
            NSColor(calibratedRed: 0.97, green: 0.18, blue: 0.53, alpha: 1).setStroke()
        }
        path.setLineDash([4,3],count:2,phase:0);path.lineWidth=1.5;path.stroke()
    }
}
let panel=NSPanel(contentRect:.zero,styleMask:[.nonactivatingPanel,.borderless],backing:.buffered,defer:true)
panel.backgroundColor = .clear; panel.isOpaque=false;panel.hasShadow=false;panel.ignoresMouseEvents=true
panel.level = .floating;panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.transient]
panel.contentView=Dashes()
func outline(_ r:CGRect){
    guard let first=NSScreen.screens.first else{return}
    panel.setFrame(CGRect(x:r.minX,y:first.frame.height-r.maxY,width:r.width,height:r.height),display:true)
    panel.orderFrontRegardless()
}
func frontWindow(_ p:CGPoint)->(pid_t,CGWindowID,CGRect)?{
    guard let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] else{return nil}
    for w in list {
        guard w[kCGWindowLayer as String] as? Int==0,let pid=w[kCGWindowOwnerPID as String] as? pid_t,
          let id=w[kCGWindowNumber as String] as? CGWindowID,let b=w[kCGWindowBounds as String] as? NSDictionary,
          let box=CGRect(dictionaryRepresentation:b),box.contains(p) else{continue}
        return (pid,id,box)
    }
    return nil
}
struct Start{let pt:CGPoint;let pid:pid_t;let wid:CGWindowID;let box:CGRect;let hit:AXUIElement?}
var swallow=false,disabled=false,serial=0,skip=Set<pid_t>([getppid()]),start:Start?
var tap:CFMachPort?
struct ReviewTarget {
    var token:String
    let start:Start
    let rect:CGRect
    let url:String?
    let signature:[UInt8]
    let frame:CGRect
    var document:AXUIElement?
    var tab:AXUIElement?
    var location:String?
    var window:AXUIElement?
    var windowLocation:String?
    var viewportID=UUID().uuidString
    var scrollEpoch=0
}
// AXWebArea stays alive when Chrome backgrounds a tab and dies on reload.
// Full locations never leave this helper. The host only gets the cleaned route.
func documentRoot(_ hit:AXUIElement?)->AXUIElement? {
    var node=hit,root:AXUIElement?
    for _ in 0..<32 {
        guard let el=node else{break}
        if text(el,"AXRole")=="AXWebArea"{root=el}
        node=element(el,"AXParent")
    }
    return root
}
func fullLocation(_ root:AXUIElement)->String? {
    (attr(root,"AXURL") as? URL)?.absoluteString ?? (attr(root,"AXURL") as? String)
}
func selectedTab(_ win:AXUIElement)->AXUIElement?{
    var queue=[win], remaining=220
    while !queue.isEmpty && remaining>0 {
        let e=queue.removeFirst()
        remaining-=1
        let role=text(e,"AXRole")
        if role=="AXWebArea"{continue}
        if role=="AXRadioButton" && text(e,"AXSubrole")=="AXTabButton" && attr(e,"AXSelected") as? Bool==true{return e}
        if let children=attr(e,"AXChildren") as? [AXUIElement] {queue.append(contentsOf:children.prefix(128))}
    }
    return nil
}
var targets=[String:ReviewTarget]()
// Accessibility can briefly lose a window or a document during a focus
// transition. Hide pixels immediately, then confirm loss on the next poll
// before cancelling an editor and permanently deleting its preview.
var missing=Set<String>()
var scrollEpoch=0
var reviewTarget:ReviewTarget?
func register(_ target:ReviewTarget){
    var t=target
    if t.url != nil {
        t.document=documentRoot(t.start.hit)
        t.location=t.document.flatMap(fullLocation)
        let app=AXUIElementCreateApplication(t.start.pid)
        if let window=element(app,"AXFocusedWindow"){
            t.window=window
            t.windowLocation=attr(window,"AXDocument") as? String
            t.tab=selectedTab(window)
        }
    }
    t.scrollEpoch=scrollEpoch
    if let prior=targets.values.first(where:{$0.scrollEpoch==scrollEpoch && $0.frame==t.frame && sameDocument($0,t)}) {
        t.viewportID=prior.viewportID
    }
    targets[t.token]=t
    reviewTarget=t
}
func alive(_ t:ReviewTarget)->Bool{
    if NSRunningApplication(processIdentifier:t.start.pid)?.isTerminated != false{return false}
    if let root=t.document{
        var role:CFTypeRef?
        let result=AXUIElementCopyAttributeValue(root,"AXRole" as CFString,&role)
        if result == .invalidUIElement{return false}
        if let location=t.location,let now=fullLocation(root),location != now{return false}
    }
    if let win=t.window {
        var value:CFTypeRef?
        let result=AXUIElementCopyAttributeValue(win,"AXDocument" as CFString,&value)
        if result == .invalidUIElement{return false}
        // History API updates can leave AXWebArea.AXURL unchanged.
        if let before=t.windowLocation, let now=value as? String,before != now{
            if let tab=t.tab {
                if attr(tab,"AXSelected") as? Bool==true{return false}
            } else if let root=t.document {
                let ax=AXUIElementCreateApplication(t.start.pid)
                var hit:AXUIElement?
                AXUIElementCopyElementAtPosition(ax,Float(t.rect.midX),Float(t.rect.midY),&hit)
                if let active=documentRoot(hit),CFEqual(active,root){return false}
            }
        }
    }
    if let tab=t.tab {
        var value:CFTypeRef?
        if AXUIElementCopyAttributeValue(tab,"AXRole" as CFString,&value) == .invalidUIElement{return false}
    }
    return true
}
func sameDocument(_ a:ReviewTarget,_ b:ReviewTarget)->Bool {
    guard a.start.wid==b.start.wid,a.start.pid==b.start.pid,a.url==b.url else{return false}
    if let x=a.document,let y=b.document{return CFEqual(x,y)}
    if let x=a.tab,let y=b.tab{return CFEqual(x,y)}
    return a.url==nil
}
struct Layer {
    let target:ReviewTarget
    let image:NSImage
    let paint:CGRect
    let window:NSPanel
}
var layers=[Layer]()
// Restoring a tab recaptures several regions asynchronously. Keep both
// the panels and the next selection composite in submission order.
var paintOrder=0
var pendingPaint=[String:(command:String,order:Int)]()
var hidden=Set<String>()
var scrollUntil:TimeInterval=0
func removeLayer(_ token:String){
    for layer in layers where layer.target.token==token { layer.window.orderOut(nil) }
    layers.removeAll{$0.target.token==token}
}
func composite(_ image:CGImage,_ rect:CGRect,_ target:ReviewTarget)->CGImage {
    let visible=layers.filter{$0.window.isVisible && $0.paint.intersects(rect) && sameDocument($0.target,target)}
    guard !visible.isEmpty,let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:image.width,pixelsHigh:image.height,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0) else{return image}
    bitmap.size=rect.size
    guard let ctx=NSGraphicsContext(bitmapImageRep:bitmap) else{return image}
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current=ctx
    NSImage(cgImage:image,size:rect.size).draw(in:CGRect(origin:.zero,size:rect.size))
    for l in visible {
        let r=CGRect(x:l.paint.minX-rect.minX,y:rect.maxY-l.paint.maxY,width:l.paint.width,height:l.paint.height)
        l.image.draw(in:r,from:.zero,operation:.sourceOver,fraction:1)
    }
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.cgImage ?? image
}
func addLayer(_ t:ReviewTarget,_ image:NSImage,_ paint:CGRect){
    guard let first=NSScreen.screens.first else{return}
    removeLayer(t.token)
    let box=CGRect(x:paint.minX,y:first.frame.height-paint.maxY,width:paint.width,height:paint.height)
    let w=NSPanel(contentRect:box,styleMask:[.nonactivatingPanel,.borderless],backing:.buffered,defer:true)
    w.backgroundColor = .clear;w.isOpaque=false;w.hasShadow=false;w.ignoresMouseEvents=true
    w.level = .floating;w.collectionBehavior=panel.collectionBehavior
    let view=NSImageView(frame:CGRect(origin:.zero,size:paint.size))
    view.imageScaling = .scaleAxesIndependently;view.image=image;w.contentView=view
    layers.append(Layer(target:t,image:image,paint:paint,window:w))
    layers.sort{(pendingPaint[$0.target.token]?.order ?? 0)<(pendingPaint[$1.target.token]?.order ?? 0)}
    for layer in layers where layer.window==w || layer.window.isVisible {
        layer.window.orderFrontRegardless()
    }
    if panel.isVisible{panel.orderFrontRegardless()}
}

var protectedToken=""
var reviewPaint:CGRect?
var reviewing=false
var armedUntil:TimeInterval=0
func signature(_ image:CGImage)->[UInt8] {
    var data=[UInt8](repeating:0,count:96*48)
    data.withUnsafeMutableBytes { bytes in
        let context=CGContext(data:bytes.baseAddress,width:96,height:48,bitsPerComponent:8,bytesPerRow:96,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0)
        context?.interpolationQuality = .high
        context?.draw(image,in:CGRect(x:0,y:0,width:96,height:48))
    }
    return data
}
func clear(){
    armedUntil=0
    reviewPaint=nil
    reviewing=false
    (panel.contentView as? Dashes)?.review=false
    panel.contentView?.needsDisplay=true
    (panel.contentView as? Dashes)?.selection=nil

    serial+=1; start=nil;panel.orderOut(nil)
}
func sameWindow(_ t:ReviewTarget)->Bool{
    guard let front=frontWindow(t.start.pt),front.1==t.start.wid,front.0==t.start.pid,front.2.equalTo(t.start.box) else{return false}
    let pid=NSWorkspace.shared.frontmostApplication?.processIdentifier
    return pid==t.start.pid || pid==getppid()
}
func stillOnPage(_ t:ReviewTarget)->Bool {
    let ax=AXUIElementCreateApplication(t.start.pid)
    AXUIElementSetMessagingTimeout(ax,0.06)
    guard let win=element(ax,"AXFocusedWindow") else{return false}
    if let tab=t.tab,attr(tab,"AXSelected") as? Bool != true{return false}
    if let doc=t.document {
        guard alive(t) else{return false}
        var hit:AXUIElement?
        AXUIElementCopyElementAtPosition(ax,Float(t.rect.midX),Float(t.rect.midY),&hit)
        guard let root=documentRoot(hit),CFEqual(root,doc) else{return false}
    }
    return t.url == nil || pageURL(win,nil)==t.url
}
func endReview(_ expired:Bool=false){
    guard reviewing,let target=reviewTarget else{return}
    clear();reviewTarget=nil
    if expired {send(["type":"dismiss","token":protectedToken])}
    else {send(["type":"unframe","token":target.token])}
    protectedToken=""
}
func release(_ token:String,_ expired:Bool=false){
    if reviewTarget?.token==token {
        if reviewing && expired {endReview(true)}
        else {clear();reviewTarget=nil}
    }
    removeLayer(token)
    pendingPaint.removeValue(forKey:token)
    hidden.remove(token)
    missing.remove(token)
    targets.removeValue(forKey:token)
    if expired{send(["type":"expired","token":token])}
}
func fly(_ line:String){
    guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,let first=NSScreen.screens.first else{return}
    let points=line.split(separator:" ").dropFirst().compactMap{Double($0)}
    guard points.count==4,points.allSatisfy({$0.isFinite}) else{return}
    let start=CGPoint(x:points[0]-16,y:first.frame.height-points[1]-16)
    let end=CGPoint(x:points[2]-16,y:first.frame.height-points[3]-16)
    let dot=NSPanel(contentRect:CGRect(origin:start,size:CGSize(width:32,height:32)),styleMask:[.nonactivatingPanel,.borderless],backing:.buffered,defer:true)
    dot.isOpaque=false;dot.backgroundColor = .clear;dot.hasShadow=false;dot.ignoresMouseEvents=true
    dot.level = .floating;dot.collectionBehavior=panel.collectionBehavior
    let view=NSView(frame:CGRect(x:0,y:0,width:32,height:32))
    let light=CAGradientLayer()
    light.frame=view.bounds;light.type = .radial
    light.startPoint=CGPoint(x:0.5,y:0.5);light.endPoint=CGPoint(x:1,y:1)
    let color=NSColor(calibratedRed:0.96,green:0.15,blue:0.5,alpha:1)
    light.colors=[color.cgColor,color.withAlphaComponent(0.48).cgColor,color.withAlphaComponent(0).cgColor]
    view.wantsLayer=true;view.layer=light;dot.contentView=view
    dot.orderFrontRegardless()
    NSAnimationContext.runAnimationGroup({context in
        context.duration=0.42
        context.timingFunction=CAMediaTimingFunction(controlPoints:0.32,0,0.36,1)
        dot.animator().setFrameOrigin(end)
        dot.animator().alphaValue=0.25
    },completionHandler:{dot.orderOut(nil)})
}
func overControls(_ p:CGPoint)->Bool {
    guard let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] else{return false}
    for w in list {
        guard let b=w[kCGWindowBounds as String] as? NSDictionary,let box=CGRect(dictionaryRepresentation:b),box.contains(p) else{continue}
        if w[kCGWindowOwnerPID as String] as? pid_t==getppid(){return true}
        if w[kCGWindowLayer as String] as? Int==0{return false}
    }
    return false
}
@MainActor func review(_ line:String) async {
    let parts=line.split(separator:" ")
    guard parts.count==4 || parts.count==8 else{return}
    var shown=false, reason="target"
    defer{if parts[1] != "return"{send(["type":"review","id":String(parts[1]),"shown":shown,"reason":reason])}}
    let own=serial,focus=parts[0]=="review"
    let token=String(parts[2])
    guard let t=targets[token] else{return}
    let repaint="paint return "+parts.dropFirst(2).joined(separator:" ")
    if parts[1] != "return" {
        paintOrder+=1
        pendingPaint[token]=(repaint,paintOrder)
    }
    guard let pending=pendingPaint[token],pending.command==repaint else{return}
    reason="window"
    guard alive(t),sameWindow(t),stillOnPage(t) else{
        if pendingPaint[token] != nil{hidden.insert(token)}
        return
    }
    reason="image"
    guard let bytes=Data(base64Encoded:String(parts[3])),let image=NSImage(data:bytes) else{return}
    // The page may have reflowed outside the selected item. Paint that
    // region too while keeping the original target and controls anchored.
    var paint=t.rect
    if parts.count==8 {
        let a=parts.suffix(4).compactMap{Int($0)}
        guard a.count==4,a.allSatisfy({$0 >= -5000 && $0 <= 5000}),a[2]>0,a[3]>0 else{return}
        paint=CGRect(x:t.rect.minX+CGFloat(a[0]),y:t.rect.minY+CGFloat(a[1]),width:CGFloat(a[2]),height:CGFloat(a[3]))
        guard t.frame.contains(paint),paint.contains(t.rect),t.start.box.contains(paint) else{return}
    }
    reason="capture"
    do{
        let content=try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true)
        guard let window=content.windows.first(where:{$0.windowID==t.start.wid && $0.owningApplication?.processID==t.start.pid}),
            let display=content.displays.first(where:{$0.frame.contains(t.rect)}),window.frame.equalTo(t.start.box) else{return}
        let filter=SCContentFilter(display:display,including:[window])
        let cfg=SCStreamConfiguration()
        cfg.sourceRect=t.rect.offsetBy(dx:-display.frame.minX,dy:-display.frame.minY)
        let scale=min(CGFloat(filter.pointPixelScale),1900/max(t.rect.width,t.rect.height))
        cfg.width=Int(t.rect.width*scale);cfg.height=Int(t.rect.height*scale);cfg.showsCursor=false
        let current=try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg)
        reason="changed"
        guard targets[token] != nil,pendingPaint[token]?.order==pending.order,sameWindow(t),stillOnPage(t) else{return}
        reason="pixels"
        let differences=zip(signature(current),t.signature).map{abs(Int($0.0)-Int($0.1))}
        // A caret or small animation can change during an edit. A scrolled
        // page or a different selection must never receive the overlay.
        guard differences.filter({$0>10}).count<=differences.count/20,
              differences.reduce(0,+)<=differences.count*2 else{return}
        reason="shown"
        hidden.remove(token)
        addLayer(t,image,paint)
        shown=true
        guard focus,own==serial,start==nil else{return}
        clear()
        reviewTarget=t
        (panel.contentView as? Dashes)?.review=true
        panel.contentView?.needsDisplay=true
        outline(t.rect)
        reviewPaint=paint
        reviewing=true
    }catch{return}
}
// Display capture is available only on the explicit Screenshot action. Public
// web and managed Chrome previews use the same scale and display coordinates.
@MainActor func exportShot(_ line:String) async {
    let parts=line.split(separator:" ")
    guard parts.count==4 || parts.count==10 else{return}
    var saved=false
    defer {send(["type":"shot","id":String(parts[1]),"saved":saved])}
    let own=serial
    guard let data=Data(base64Encoded:String(parts[3])),let path=String(data:data,encoding:.utf8) else{return}
    let draft:NSImage?,paint:CGRect,rect:CGRect
    let valid:()->Bool
    var original:[UInt8]?
    if parts.count==4 {
        guard reviewing,let t=reviewTarget,t.token==parts[2],let area=reviewPaint,
              let image=layers.first(where:{$0.target.token==t.token && $0.window.isVisible})?.image else{return}
        valid={reviewing && reviewTarget?.token==t.token && sameWindow(t) && stillOnPage(t)}
        draft=image;paint=area;rect=t.rect;original=t.signature
    } else {
        guard let pid=pid_t(parts[4]),skip.contains(pid),pid != getppid(),
          let raw=Data(base64Encoded:String(parts[9])),let url=String(data:raw,encoding:.utf8) else{return}
        let values=parts[5...8].compactMap{Int($0)}
        guard values.count==4 else{return}
        rect=CGRect(x:values[0],y:values[1],width:values[2],height:values[3])
        let pt=CGPoint(x:rect.midX,y:rect.midY)
        guard let front=frontWindow(pt),front.0==pid,front.2.contains(rect) else{return}
        let start=Start(pt:pt,pid:pid,wid:front.1,box:front.2,hit:nil)
        let target=ReviewTarget(token:String(parts[2]),start:start,rect:rect,url:url,signature:[],frame:front.2)
        valid={protectedToken==target.token && sameWindow(target) && stillOnPage(target)}
        draft=nil;paint=rect
    }
    guard valid(),let content=try? await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true),
          let display=content.displays.first(where:{$0.frame.contains(rect) && $0.frame.contains(paint)}) else{return}
    let excluded=content.windows.filter {
        let pid=$0.owningApplication?.processID
        return pid==getpid() || pid==getppid() || $0.windowID==CGWindowID(panel.windowNumber)
    }
    let filter=SCContentFilter(display:display,excludingWindows:excluded)
    if #available(macOS 14.2,*) { filter.includeMenuBar=true }
    let cfg=SCStreamConfiguration()
    let view=display.frame,scale=CGFloat(filter.pointPixelScale)
    cfg.width=Int(view.width*scale);cfg.height=Int(view.height*scale);cfg.showsCursor=false
    guard cfg.width*cfg.height<=40_000_000,
      let image=try? await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg),
      own==serial,valid() else{return}
    if let original {
        guard let crop=image.cropping(to:rect.offsetBy(dx:-view.minX,dy:-view.minY).applying(CGAffineTransform(scaleX:scale,y:scale))) else{return}
        let differences=zip(signature(crop),original).map{abs(Int($0.0)-Int($0.1))}
        guard differences.reduce(0,+)<=differences.count*4,differences.filter({$0>15}).count<=differences.count/12 else{return}
    }
    func local(_ box:CGRect)->CGRect {
        CGRect(x:box.minX-view.minX,y:view.maxY-box.maxY,width:box.width,height:box.height)
    }
    do {
        // Managed Chrome already paints the dashed boundary inside its window.
        let combined=draft != nil && reviewTarget != nil ? composite(image,view,reviewTarget!) : image
        try saveShot(combined,view.size,URL(fileURLWithPath:path),nil,.zero,draft == nil ? nil : local(rect))
        saved=true
    } catch {return}
}
func webFrame(_ hit:AXUIElement?,_ window:CGRect)->CGRect{
    var node=hit
    var result=window
    for _ in 0..<20{
        guard let el=node else{break}
        if text(el,"AXRole")=="AXWebArea",let box=bounds(el),box.width>300{
            result=box.intersection(window)
        }
        node=element(el,"AXParent")
    }
    return result.isEmpty ? window : result.integral
}
// Ask only after Enter, with the same token used for in-place review. Never
// substitute the entire display, window, browser toolbar or a different tab.
@MainActor func visiblePage(_ line:String) async {
    let parts=line.split(separator:" ")
    guard parts.count==3 else{return}
    var response:[String:Any]=["type":"viewport","id":String(parts[1])]
    defer{send(response)}
    guard let t=targets[String(parts[2])],sameWindow(t),stillOnPage(t),
          t.url != nil,t.start.box.contains(t.frame),t.frame.contains(t.rect),
          !t.frame.equalTo(t.start.box),webFrame(t.start.hit,t.start.box).equalTo(t.frame) else{return}
    let own=serial
    guard let content=try? await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true),
      let window=content.windows.first(where:{$0.windowID==t.start.wid && $0.owningApplication?.processID==t.start.pid}),
      let display=content.displays.first(where:{$0.frame.contains(t.frame)}), window.frame.equalTo(t.start.box),
      own==serial,sameWindow(t),stillOnPage(t) else{return}
    let filter=SCContentFilter(display:display,including:[window])
    let cfg=SCStreamConfiguration()
    cfg.sourceRect=t.frame.offsetBy(dx:-display.frame.minX,dy:-display.frame.minY)
    guard t.frame.width*t.frame.height<=9_000_000 else{return}
    cfg.width=Int(t.frame.width);cfg.height=Int(t.frame.height);cfg.showsCursor=false
    guard let image=try? await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg),
      own==serial,sameWindow(t),stillOnPage(t),
      let selected=image.cropping(to:t.rect.offsetBy(dx:-t.frame.minX,dy:-t.frame.minY)) else{return}
    let differences=zip(signature(selected),t.signature).map{abs(Int($0.0)-Int($0.1))}
    guard differences.reduce(0,+)<=differences.count*4,
      differences.filter({$0>15}).count<=differences.count/12 else{return}
    // Withhold the extra live viewport on pages containing editable controls.
    // Only examine accessibility roles. Never read form contents.
    var parent=t.start.hit,area:AXUIElement?
    for _ in 0..<20 {
        guard let e=parent else{break}
        if text(e,"AXRole")=="AXWebArea"{area=e}
        parent=element(e,"AXParent")
    }
    guard let root=area else{return}
    var stack=[root],remaining=500
    let limit=ProcessInfo.processInfo.systemUptime+0.24
    while let node=stack.popLast(){
        remaining-=1
        guard remaining>=0,ProcessInfo.processInfo.systemUptime<limit else{return}
        let role=text(node,"AXRole")
        if role.isEmpty || ["AXTextField","AXTextArea","AXSearchField","AXComboBox","AXPopUpButton"].contains(role){return}
        if let children=attr(node,"AXChildren") as? [AXUIElement]{
            if children.count>remaining{return}
            stack.append(contentsOf:children)
        }
    }
    guard let data=NSBitmapImageRep(cgImage:composite(image,t.frame,t)).representation(using:.jpeg,properties:[.compressionFactor:0.87]),data.count<=3_500_000 else{return}
    response["jpeg"]=data.base64EncodedString()
    response["width"]=image.width
    response["height"]=image.height
}
// A managed preview can be deliberately redirected to another project. Bind
// the existing masked crop to the same managed browser without recapturing it.
func bindPreview(_ line:String) {
    let parts=line.split(separator:" ")
    guard parts.count==10 else{return}
    var bound=false
    defer{send(["type":"bound","id":String(parts[1]),"shown":bound])}
    let numbers=parts[4...7].compactMap{Int($0)}
    guard let pid=pid_t(parts[3]),skip.contains(pid),pid != getppid(),numbers.count==4,
      let data=Data(base64Encoded:String(parts[8])),let url=String(data:data,encoding:.utf8),
      let bytes=Data(base64Encoded:String(parts[9])),let image=NSBitmapImageRep(data:bytes)?.cgImage else{return}
    let rect=CGRect(x:numbers[0],y:numbers[1],width:numbers[2],height:numbers[3])
    let pt=CGPoint(x:rect.midX,y:rect.midY)
    guard let front=frontWindow(pt),front.0==pid,front.2.contains(rect) else{return}
    let ax=AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(ax,0.08)
    var hit:AXUIElement?
    AXUIElementCopyElementAtPosition(ax,Float(pt.x),Float(pt.y),&hit)
    let original=Start(pt:pt,pid:pid,wid:front.1,box:front.2,hit:hit)
    let frame=webFrame(hit,front.2)
    let target=ReviewTarget(token:String(parts[2]),start:original,rect:rect,url:url,signature:signature(image),frame:frame)
    guard frame.contains(rect),!frame.equalTo(front.2),stillOnPage(target) else{return}
    clear()
    register(target)
    bound=true
}

func failure(_ code:String){clear();send(["type":"error","code":code])}
@MainActor func capture(_ s:Start,_ end:CGPoint,_ own:Int) async {
    guard serial==own else{return}
    guard CGPreflightScreenCaptureAccess() else{return failure("SCREEN_PERMISSION")}
    guard let app=NSRunningApplication(processIdentifier:s.pid),app.isActive,
      let bundle=app.bundleIdentifier,frontWindow(s.pt)?.1==s.wid else{return failure("SCREEN_CHANGED")}
    let ax=AXUIElementCreateApplication(s.pid)
    AXUIElementSetMessagingTimeout(ax,0.08)
    let win=element(ax,"AXFocusedWindow")
    let isBrowser=browsers.contains(bundle)
    let url=isBrowser ? win.flatMap{pageURL($0,s.hit)} : nil
    var rect=CGRect(x:min(s.pt.x,end.x),y:min(s.pt.y,end.y),width:abs(s.pt.x-end.x),height:abs(s.pt.y-end.y))
    if max(rect.width,rect.height)<5{
        if let el=s.hit, let r=bounds(el),r.width>3,r.height>3,r.width<850,r.height<480,r.contains(s.pt){
            rect=r.insetBy(dx:-14,dy:-14)
        }else{rect=CGRect(x:s.pt.x-140,y:s.pt.y-72,width:280,height:144)}
    }
    if rect.width<6{rect=rect.insetBy(dx:-10,dy:0)}
    if rect.height<6{rect=rect.insetBy(dx:0,dy:-10)}
    rect=rect.integral.intersection(s.box)
    guard rect.width>=4,rect.height>=4 else{return failure("SCREEN_CHANGED")}
    do {
        let content=try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true)
        guard own==serial else{return}
        guard let window=content.windows.first(where:{$0.windowID==s.wid && $0.owningApplication?.processID==s.pid}),
          let display=content.displays.first(where:{$0.frame.contains(rect)}),window.frame.equalTo(s.box) else{return failure("ONE_WINDOW")}
        let filter=SCContentFilter(display:display,including:[window])
        let cfg=SCStreamConfiguration()
        cfg.sourceRect=rect.offsetBy(dx:-display.frame.minX,dy:-display.frame.minY)
        let scale=min(CGFloat(filter.pointPixelScale),1900/max(rect.width,rect.height))
        cfg.width=Int(rect.width*scale);cfg.height=Int(rect.height*scale);cfg.showsCursor=false
        let image=try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg)
        guard own==serial else{return}
        guard app.isActive,frontWindow(s.pt)?.1==s.wid,
          !isBrowser || url==win.flatMap({pageURL($0,s.hit)}) else{return failure("SCREEN_CHANGED")}
        let token=UUID().uuidString
        let frame=webFrame(s.hit,s.box)
        register(ReviewTarget(token:token,start:s,rect:rect,url:url,signature:signature(image),frame:frame))
        guard let t=reviewTarget,let data=NSBitmapImageRep(cgImage:composite(image,rect,t)).representation(using:.png,properties:[:]),data.count<=5000000 else{release(token);return failure("CONTEXT_TOO_LARGE")}
        outline(rect)
        send(["token":token,"viewportID":t.viewportID,"frame":["width":frame.width,"height":frame.height,"x":rect.minX-frame.minX,"y":rect.minY-frame.minY],"type":"selection","app":app.localizedName ?? bundle,"bundle":bundle,"browser":isBrowser,"url":url ?? "",
              "x":rect.minX,"y":rect.minY,"width":rect.width,"height":rect.height,
              "screen":["width":display.frame.width,"height":display.frame.height,"x":display.frame.minX,"y":display.frame.minY], "display":String(display.displayID),"widthPx":image.width,"heightPx":image.height,"png":data.base64EncodedString()])
    }catch{if own==serial{failure("SCREEN_PERMISSION")}}
}
// Relinquish the preview on default Mac screenshot shortcuts. Pass the
// original system event through unchanged and never log keyboard input.
func screenshotShortcut(_ code:Int64,_ flags:CGEventFlags)->Bool {
    flags.contains([.maskCommand,.maskShift]) && [20,21,23,22].contains(code)
}
func externalCapture(){
    guard !protectedToken.isEmpty else{return}
    let token=protectedToken
    protectedToken=""
    if let t=reviewTarget,reviewing{removeLayer(t.token)}
    clear();reviewTarget=nil
    send(["type":"outsideCapture","token":token])
}
let screenshotObserver=NSWorkspace.shared.notificationCenter.addObserver(forName:NSWorkspace.didLaunchApplicationNotification,object:nil,queue:.main){note in
    guard let app=note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
          ["com.apple.screencaptureui","com.apple.Screenshot"].contains(app.bundleIdentifier ?? "") else{return}
    externalCapture()
}
let callback:CGEventTapCallBack={ _,kind,event,_ in
    let pass=Unmanaged.passUnretained(event)
    if kind == .tapDisabledByTimeout || kind == .tapDisabledByUserInput{
        if reviewing{endReview()}else{clear()};if let port=tap{CGEvent.tapEnable(tap:port,enable:true)};return pass
    }
    if kind == .keyDown && !protectedToken.isEmpty && screenshotShortcut(event.getIntegerValueField(.keyboardEventKeycode),event.flags){
        externalCapture()
        return pass
    }
    if kind == .leftMouseUp && swallow{
        swallow=false
        if let s=start {start=nil;panel.orderOut(nil)
            let token=serial,end=event.location
            Task{@MainActor in await capture(s,end,token)}
        }
        return nil
    }
    if kind == .scrollWheel {scrollEpoch+=1}
    if kind == .scrollWheel && !pendingPaint.isEmpty && !overControls(event.location) {
        scrollUntil=ProcessInfo.processInfo.systemUptime+0.3
        // A scroll back to the original position must retry hidden paints too.
        for target in targets.values where target.start.box.contains(event.location) && pendingPaint[target.token] != nil {
            hidden.insert(target.token)
        }
        for layer in layers where hidden.contains(layer.target.token) && layer.window.isVisible {
            layer.window.orderOut(nil)
        }
        if reviewing{endReview()}
    }
    if kind == .leftMouseDown && reviewing && !overControls(event.location){endReview()}
    if disabled{return pass}
    if kind == .keyDown{
        let key=event.getIntegerValueField(.keyboardEventKeycode)
        if [49,115,116,119,121,125,126].contains(key){scrollEpoch+=1}
        if key==53 && kind == .keyDown && (start != nil || panel.isVisible || armedUntil>ProcessInfo.processInfo.systemUptime){
            if reviewing{endReview()}else{clear();send(["type":"dismiss","token":protectedToken])};return nil
        }
        return pass
    }
    let point=event.location
    if kind == .leftMouseDragged && swallow{
        if let s=start{outline(CGRect(x:min(point.x,s.pt.x),y:min(point.y,s.pt.y),width:abs(point.x-s.pt.x),height:abs(point.y-s.pt.y)).intersection(s.box))}
        return nil
    }
    // Sample S only on a primary click. A missed key-up can never arm
    // a subsequent click. No character stream is required for selection.
    guard kind == .leftMouseDown,
      event.flags.intersection([.maskCommand,.maskAlternate,.maskControl,.maskShift]).isEmpty,
      (armedUntil>ProcessInfo.processInfo.systemUptime || CGEventSource.keyState(.combinedSessionState,key:1)),
      let (pid,wid,box)=frontWindow(point),!skip.contains(pid),NSWorkspace.shared.frontmostApplication?.processIdentifier==pid else{return pass}
    let ax=AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(ax,0.045)
    if let focus=element(ax,"AXFocusedUIElement"),["AXTextArea","AXTextField","AXComboBox","AXSearchField"].contains(text(focus,"AXRole")){return pass}
    var hit:AXUIElement?
    AXUIElementCopyElementAtPosition(ax,Float(point.x),Float(point.y),&hit)
    if let el=hit,text(el,"AXSubrole")=="AXSecureTextField"{return pass}
    if reviewing{endReview()}
    armedUntil=0
    serial+=1;swallow=true
    start=Start(pt:point,pid:pid,wid:wid,box:box,hit:hit)
    return nil
}
let mask:[CGEventType]=[.leftMouseDown,.leftMouseDragged,.leftMouseUp,.keyDown,.scrollWheel]
tap=CGEvent.tapCreate(tap:.cgSessionEventTap,place:.headInsertEventTap,options:.defaultTap,eventsOfInterest:mask.reduce(CGEventMask(0)){$0 | (1 << $1.rawValue)},callback:callback,userInfo:nil)
guard let port=tap else{failure("ACCESSIBILITY_PERMISSION");exit(1)}
CFRunLoopAddSource(CFRunLoopGetMain(),CFMachPortCreateRunLoopSource(kCFAllocatorDefault,port,0),.commonModes)
CGEvent.tapEnable(tap:port,enable:true)
status()
DispatchQueue.global().async{
    while let line=readLine(){
        DispatchQueue.main.async{
            if line.hasPrefix("fly "){fly(line)}
            if line.hasPrefix("protect "){protectedToken=String(line.dropFirst(8))}
            if line.hasPrefix("bind "){bindPreview(line)}
            if line.hasPrefix("shot "){Task{@MainActor in await exportShot(line)}}
            if line.hasPrefix("viewport "){Task{@MainActor in await visiblePage(line)}}
            if line.hasPrefix("review ") || line.hasPrefix("paint "){Task{@MainActor in await review(line)}}
            if line.hasPrefix("duplicate "){
                let args=line.split(separator:" ")
                if args.count==3,var copy=targets[String(args[1])]{
                    copy.token=String(args[2])
                    targets[copy.token]=copy
                }
            }
            if line.hasPrefix("release "){release(String(line.dropFirst(8)))}
            if line.hasPrefix("keep "),reviewing,reviewTarget?.token==String(line.dropFirst(5)){clear();reviewTarget=nil}
            if line=="arm" && !disabled{armedUntil=ProcessInfo.processInfo.systemUptime+10}
            if line=="clear"{clear();reviewTarget=nil}
            if line=="hide"{clear()}
            if line=="pause"{clear();disabled=true}
            if line=="resume"{disabled=false}
            if line.hasPrefix("skip "){skip=Set(line.split(separator:" ").dropFirst().compactMap{pid_t($0)}+[getppid()])}
        }
    }
    exit(0)
}
let monitor=Timer.scheduledTimer(withTimeInterval:0.32,repeats:true){_ in
    MainActor.assumeIsolated {
        for t in Array(targets.values) {
            if !alive(t) {
                if !missing.insert(t.token).inserted {release(t.token,true);continue}
                if pendingPaint[t.token] != nil {
                    for l in layers where l.target.token==t.token{l.window.orderOut(nil)}
                    hidden.insert(t.token)
                }
                if reviewTarget?.token==t.token{panel.orderOut(nil)}
                continue
            }
            if missing.remove(t.token) != nil && reviewTarget?.token==t.token && sameWindow(t) && stillOnPage(t) {
                if reviewing {outline(t.rect)}
            }
            guard pendingPaint[t.token] != nil else{continue}
            if !sameWindow(t) || !stillOnPage(t) {
                for l in layers where l.target.token==t.token{l.window.orderOut(nil)}
                hidden.insert(t.token)
                if reviewing && reviewTarget?.token==t.token{endReview()}
            }
        }
        if ProcessInfo.processInfo.systemUptime>scrollUntil && start==nil{
            for key in Array(hidden) {
                guard !missing.contains(key),let t=targets[key],sameWindow(t),stillOnPage(t),let line=pendingPaint[key]?.command else{continue}
                hidden.remove(key)
                Task{@MainActor in await review(line)}
            }
        }
    }
}
application.run()
