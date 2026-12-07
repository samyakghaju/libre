// Renders the app icons into LibreCorsa/Assets.xcassets/AppIcon.appiconset from icon-ios.svg (one opaque 1024 px
// image for iPhone, iPad and the App Store: iOS takes no transparency and rounds the corners itself) and
// icon-macos.svg (the Mac's ten sizes, its rounded square drawn in).
//
// Usage, from apple/: swift scripts/make-icons.swift
import AppKit
import ImageIO
import UniformTypeIdentifiers

let apple = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let here = apple.appendingPathComponent("scripts")
let iconSet = apple.appendingPathComponent("LibreCorsa/Assets.xcassets/AppIcon.appiconset")

struct IconError: Error, CustomStringConvertible { let description: String }

func render(_ svg: String, size: Int, opaque: Bool, to name: String) throws {
  guard let image = NSImage(contentsOf: here.appendingPathComponent(svg)) else { throw IconError(description: "can't read \(svg)") }
  // No alpha channel at all for iOS (noneSkipLast), as App Store Connect wants
  let alpha: CGImageAlphaInfo = opaque ? .noneSkipLast : .premultipliedLast
  guard let space = CGColorSpace(name: CGColorSpace.sRGB),
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                            bitmapInfo: alpha.rawValue)
  else { throw IconError(description: "no bitmap context") }
  context.interpolationQuality = .high
  if opaque {
    context.setFillColor(CGColor(srgbRed: 0x07 / 255, green: 0x08 / 255, blue: 0x0C / 255, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: size, height: size))
  }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
  image.draw(in: NSRect(x: 0, y: 0, width: size, height: size), from: .zero, operation: .sourceOver, fraction: 1)
  NSGraphicsContext.restoreGraphicsState()
  guard let cgImage = context.makeImage(),
    let out = CGImageDestinationCreateWithURL(iconSet.appendingPathComponent(name) as CFURL, UTType.png.identifier as CFString, 1, nil)
  else { throw IconError(description: "can't write \(name)") }
  CGImageDestinationAddImage(out, cgImage, nil)
  guard CGImageDestinationFinalize(out) else { throw IconError(description: "can't write \(name)") }
  print("\(name) (\(size) px)")
}

try render("icon-ios.svg", size: 1024, opaque: true, to: "icon-ios-1024.png")
for points in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    try render("icon-macos.svg", size: points * scale, opaque: false, to: "icon-mac-\(points)@\(scale)x.png")
  }
}
