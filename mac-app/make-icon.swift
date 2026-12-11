// Draws the app icon (1024x1024 PNG). Usage: swift make-icon.swift out.png
import AppKit
let size: CGFloat = 1024
let img = NSImage(size: NSSize(width: size, height: size))
img.lockFocus()
let inset: CGFloat = 100
let rect = NSRect(x: inset, y: inset, width: size - 2*inset, height: size - 2*inset)
let path = NSBezierPath(roundedRect: rect, xRadius: 185, yRadius: 185)
NSGraphicsContext.current?.saveGraphicsState()
let shadow = NSShadow(); shadow.shadowBlurRadius = 24; shadow.shadowOffset = NSSize(width: 0, height: -10)
shadow.shadowColor = NSColor.black.withAlphaComponent(0.3); shadow.set()
NSGradient(starting: NSColor(calibratedRed: 0.10, green: 0.60, blue: 0.62, alpha: 1),
           ending: NSColor(calibratedRed: 0.05, green: 0.30, blue: 0.45, alpha: 1))!.draw(in: path, angle: -90)
NSGraphicsContext.current?.restoreGraphicsState()
// Two overlapping cards
func card(_ r: NSRect, _ alpha: CGFloat) {
    let p = NSBezierPath(roundedRect: r, xRadius: 48, yRadius: 48)
    NSColor.white.withAlphaComponent(alpha).setFill(); p.fill()
}
card(NSRect(x: 300, y: 330, width: 470, height: 330), 0.35)
card(NSRect(x: 250, y: 280, width: 470, height: 330), 0.97)
// Question mark on the front card
let para = NSMutableParagraphStyle(); para.alignment = .center
let attrs: [NSAttributedString.Key: Any] = [
  .font: NSFont.systemFont(ofSize: 260, weight: .heavy),
  .foregroundColor: NSColor(calibratedRed: 0.05, green: 0.38, blue: 0.48, alpha: 1),
  .paragraphStyle: para]
"?".draw(in: NSRect(x: 250, y: 290, width: 470, height: 310), withAttributes: attrs)
img.unlockFocus()
let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
