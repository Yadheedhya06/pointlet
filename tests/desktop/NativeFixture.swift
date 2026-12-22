import AppKit

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 450, height: 240),
                      styleMask: [.titled], backing: .buffered, defer: false)
window.title = "Pointlet test window"
window.backgroundColor = .white
let label = NSTextField(labelWithString: "Pointlet Sample")
label.font = .systemFont(ofSize: 32)
label.textColor = .black
label.sizeToFit()
label.setFrameOrigin(NSPoint(x: 93, y: 82))
window.contentView!.addSubview(label)
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)

DispatchQueue.main.asyncAfter(deadline:.now()+0.8) {
    guard app.isActive,window.isKeyWindow,let screen=NSScreen.screens.first else {exit(2)}
    let x = Int(window.frame.minX)+48
    let y = Int(screen.frame.height-window.frame.minY)-160
    print(x,y,x+345,y+100)
    fflush(stdout)
}
DispatchQueue.main.asyncAfter(deadline:.now()+9){exit(5)}
app.run()
