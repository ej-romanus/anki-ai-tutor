// Draws the Socrates app icon (1024x1024 PNG): an ivory serif "S" inside a gold
// laurel wreath on a deep Aegean-blue tile. Usage: swift make-icon.swift out.png
import AppKit
let S: CGFloat = 1024
let img = NSImage(size: NSSize(width: S, height: S))
img.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext

// Tile with soft shadow
let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
let tilePath = NSBezierPath(roundedRect: tile, xRadius: 186, yRadius: 186)
NSGraphicsContext.current?.saveGraphicsState()
let sh = NSShadow(); sh.shadowBlurRadius = 28; sh.shadowOffset = NSSize(width: 0, height: -12)
sh.shadowColor = NSColor.black.withAlphaComponent(0.35); sh.set()
NSColor(calibratedRed: 0.07, green: 0.16, blue: 0.33, alpha: 1).setFill(); tilePath.fill()
NSGraphicsContext.current?.restoreGraphicsState()
NSGraphicsContext.current?.saveGraphicsState()
tilePath.addClip()
NSGradient(colors: [NSColor(calibratedRed: 0.16, green: 0.33, blue: 0.58, alpha: 1),
                    NSColor(calibratedRed: 0.06, green: 0.14, blue: 0.31, alpha: 1)])!
  .draw(fromCenter: NSPoint(x: 512, y: 640), radius: 0, toCenter: NSPoint(x: 512, y: 512), radius: 620, options: [])
// faint meander band at the bottom
NSColor(calibratedRed: 0.83, green: 0.68, blue: 0.36, alpha: 0.18).setStroke()
let band = NSBezierPath(); band.lineWidth = 10
var x: CGFloat = 120
while x < 920 {
  band.move(to: NSPoint(x: x, y: 150)); band.line(to: NSPoint(x: x, y: 196)); band.line(to: NSPoint(x: x + 46, y: 196))
  band.line(to: NSPoint(x: x + 46, y: 168)); band.line(to: NSPoint(x: x + 22, y: 168)); band.line(to: NSPoint(x: x + 22, y: 182))
  x += 64
}
band.stroke()
NSGraphicsContext.current?.restoreGraphicsState()

// Laurel wreath
let gold1 = NSColor(calibratedRed: 0.96, green: 0.82, blue: 0.48, alpha: 1)
let gold2 = NSColor(calibratedRed: 0.78, green: 0.58, blue: 0.24, alpha: 1)
let c = NSPoint(x: 512, y: 520), R: CGFloat = 290
func leaf(at p: NSPoint, angle: CGFloat, len: CGFloat, wid: CGFloat) {
  ctx.saveGState()
  ctx.translateBy(x: p.x, y: p.y); ctx.rotate(by: angle)
  let path = NSBezierPath()
  path.move(to: .zero)
  path.curve(to: NSPoint(x: len, y: 0), controlPoint1: NSPoint(x: len * 0.3, y: wid), controlPoint2: NSPoint(x: len * 0.75, y: wid * 0.8))
  path.curve(to: .zero, controlPoint1: NSPoint(x: len * 0.75, y: -wid * 0.8), controlPoint2: NSPoint(x: len * 0.3, y: -wid))
  NSGradient(starting: gold1, ending: gold2)!.draw(in: path, angle: 0)
  ctx.restoreGState()
}
for side in [-1.0, 1.0] as [CGFloat] {
  // stem
  let stem = NSBezierPath(); stem.lineWidth = 12; stem.lineCapStyle = .round
  let a0: CGFloat = -1.42, a1: CGFloat = 1.05
  for i in 0...40 {
    let a = a0 + (a1 - a0) * CGFloat(i) / 40
    let pt = NSPoint(x: c.x + side * R * cos(a), y: c.y + R * sin(a))
    i == 0 ? stem.move(to: pt) : stem.line(to: pt)
  }
  gold2.setStroke(); stem.stroke()
  // leaves in pairs along the stem
  for i in 0..<8 {
    let a = a0 + 0.16 + (a1 - a0 - 0.2) * CGFloat(i) / 7
    let pt = NSPoint(x: c.x + side * R * cos(a), y: c.y + R * sin(a))
    let tangent = atan2(cos(a), -side * sin(a)) // direction of travel up the stem
    let size = 1 - CGFloat(i) * 0.05
    leaf(at: pt, angle: tangent + side * 0.55, len: 118 * size, wid: 30 * size)   // outer
    leaf(at: pt, angle: tangent - side * 0.65, len: 98 * size, wid: 26 * size)    // inner
  }
  leaf(at: NSPoint(x: c.x + side * R * cos(a1), y: c.y + R * sin(a1)),
       angle: atan2(cos(a1), -side * sin(a1)), len: 100, wid: 26)                   // tip
}
// ribbon tie at the bottom
let tie = NSBezierPath(ovalIn: NSRect(x: 490, y: 214, width: 44, height: 30))
gold2.setFill(); tie.fill()

// Serif S
let para = NSMutableParagraphStyle(); para.alignment = .center
let font = NSFont(name: "Didot-Bold", size: 420) ?? NSFont(name: "Baskerville-SemiBold", size: 420) ?? NSFont.systemFont(ofSize: 400, weight: .bold)
let sShadow = NSShadow(); sShadow.shadowBlurRadius = 14; sShadow.shadowOffset = NSSize(width: 0, height: -6)
sShadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
let attrs: [NSAttributedString.Key: Any] = [.font: font, .paragraphStyle: para, .shadow: sShadow,
  .foregroundColor: NSColor(calibratedRed: 0.98, green: 0.95, blue: 0.88, alpha: 1)]
let str = NSAttributedString(string: "S", attributes: attrs)
let b = str.boundingRect(with: NSSize(width: 800, height: 800), options: [.usesLineFragmentOrigin])
str.draw(in: NSRect(x: 112, y: c.y - b.height / 2 + 10, width: 800, height: b.height))
img.unlockFocus()
let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))

// Package the PNG renditions directly when iconutil is unavailable.
if CommandLine.arguments.count == 3 {
    func chunk(_ type:String, _ bytes:Data) -> Data {
        var result = Data(type.utf8)
        var length = UInt32(bytes.count + 8).bigEndian
        withUnsafeBytes(of:&length) { result.append(contentsOf:$0) }
        result.append(bytes)
        return result
    }
    var payload = Data()
    for (type,size) in [("icp4",16),("icp5",32),("icp6",64),("ic07",128),("ic08",256),("ic09",512),("ic10",1024)] {
        let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:size,pixelsHigh:size,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:bitmap)
        NSGraphicsContext.current?.imageInterpolation = .high
        img.draw(in:NSRect(x:0,y:0,width:size,height:size))
        NSGraphicsContext.restoreGraphicsState()
        payload.append(chunk(type,bitmap.representation(using:.png,properties:[:])!))
    }
    try chunk("icns",payload).write(to:URL(fileURLWithPath:CommandLine.arguments[2]))
}
