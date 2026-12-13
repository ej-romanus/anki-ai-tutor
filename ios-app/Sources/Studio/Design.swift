import SwiftUI

import CoreText

let iris = Color(red:0,green:0.467,blue:0.784)
let lagoon = iris
let cardColors = [Color(rgb:0x59a9e9),Color(rgb:0xffcf39),Color(rgb:0xef4275),Color(rgb:0x70bf75),Color(rgb:0x7ab5b4)]
let stages = ["New","Learning","Relearning","Young","Mature"]
extension Color {
    init(rgb:Int) {
        self.init(red:Double(rgb >> 16)/255,green:Double((rgb >> 8) & 255)/255,blue:Double(rgb & 255)/255)
    }
}
struct Ink {
    var dark:Bool
    var palette:StudyTheme
    init(_ mode:ColorScheme,palette:StudyTheme = .current) { dark = mode == .dark; self.palette = palette }
    var canvas:Color { palette.color("canvas",Color(rgb:dark ? 0x171717 : 0xeeeeee)) }
    var panel:Color { palette.color("panel",Color(rgb:dark ? 0x2c2c2c : 0xffffff)) }
    var fg:Color { palette.color("text",Color(rgb:dark ? 0xe0e0e0 : 0x212121)) }
    var muted:Color { palette.color("muted",Color(rgb:dark ? 0x9e9e9e : 0x707070)) }
    var line:Color { palette.color("line",Color(rgb:dark ? 0x343434 : 0xdadada)) }
    var hover:Color { fg.opacity(dark ? 0.05 : 0.065) }
    var link:Color { palette.color("accent",dark ? Color(rgb:0x5aaaf1) : iris) }
}
extension Font {
    private static let fonts:Void = {
        for weight in ["Regular","Medium","Bold"] {
            if let url = Bundle.main.url(forResource:"Poppins-"+weight,withExtension:"woff2") {
                CTFontManagerRegisterFontsForURL(url as CFURL,.process,nil)
            }
        }
    }()
    static func pop(_ size:CGFloat,_ weight:String = "Regular") -> Font {
        _ = fonts
        return .custom("Poppins-"+weight,size:size,relativeTo:.body)
    }
}
struct Caption:View {
    let text:String
    init(_ text:String) { self.text = text }
    @Environment(\.colorScheme) var mode
    var body:some View {
        Text(text.uppercased()).font(.pop(10,"Bold")).tracking(1.25).foregroundStyle(Ink(mode).muted)
    }
}
struct Panel:ViewModifier {
    @Environment(\.colorScheme) var mode
    @AppStorage("studio.palette") var paletteData = Data()
    let radius:CGFloat
    func body(content:Content) -> some View {
        let palette = StudyTheme.decode(paletteData)
        let shape = RoundedRectangle(cornerRadius:paletteData.isEmpty ? radius : palette.radius,style:.continuous)
        let ink = Ink(mode,palette:palette)
        content.background(ink.panel.opacity(palette.opacity),in:shape)
            .background { if palette.glass { shape.fill(.ultraThinMaterial) } }
            .overlay(shape.stroke(ink.fg.opacity(0.11),lineWidth:0.8))
    }
}
struct Tap: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) var reduce
    @Environment(\.isEnabled) var enabled
    func makeBody(configuration:Configuration) -> some View {
        configuration.label.contentShape(Rectangle()).opacity(!enabled ? 0.38 : configuration.isPressed ? 0.72 : 1)
            .scaleEffect(configuration.isPressed && !reduce ? 0.975 : 1)
            .animation(reduce ? nil : .easeOut(duration:0.13),value:configuration.isPressed)
    }
}
extension View {
    @ViewBuilder func crystal(_ radius:CGFloat = 26) -> some View {
        let shape = RoundedRectangle(cornerRadius:radius,style:.continuous)
        #if compiler(>=6.2)
        if #available(iOS 26,macOS 26,*) {
            self.glassEffect(.regular,in:shape)
        } else {
            background(.regularMaterial,in:shape)
        }
        #else
        background(.regularMaterial,in:shape)
        #endif
    }
    func tile() -> some View {
        padding(20).frame(maxWidth:.infinity,alignment:.leading)
            .modifier(Panel(radius:15))
    }
}
struct Press: ButtonStyle {
    var color: Color = iris
    @Environment(\.isEnabled) var enabled
    @Environment(\.accessibilityReduceMotion) var reduced
    func makeBody(configuration:Configuration) -> some View {
        configuration.label.font(.pop(14,"Medium")).padding(.horizontal,18).padding(.vertical,13)
            .foregroundStyle(.white).background(color,in:RoundedRectangle(cornerRadius:12))
            .scaleEffect(configuration.isPressed && !reduced ? 0.96 : 1)
            .animation(.easeOut(duration:0.14),value:configuration.isPressed)
            .opacity(enabled ? 1 : 0.45)
    }
}

struct Guide: View {
    let hasBackup:Bool
    let openBackup:()->Void
    let finish: (Bool)->Void
    @State private var index = 0
    @Environment(\.accessibilityReduceMotion) var reduced
    let steps = [
        ("square.stack.3d.up","Make a deck yours","Use Add for a card or Import file for a backup or tab-separated file. Your new library lives on this device, even offline."),
        ("rectangle.on.rectangle","Recall before revealing","Pick a deck and choose Study Now. Recall the answer, press Show answer and rate it. FSRS schedules your next review."),
        ("bubble.left.and.bubble.right","Think with a tutor","Open Tutor from a card. Ask for a hint, send an attempt or go deeper. Offline mode gives simple cues. Connect an AI provider in Settings for a conversation."),
        ("square.grid.2x2","All study tools","Open All study tools to edit note types, adjust deck options, filter reviews and customise the theme. On a phone, open More first."),
        ("checklist","Practise under exam conditions","Start a timed paper, flag questions and return to saved work. Mark your answers or ask a configured provider for feedback."),
        ("chart.bar.fill","Find your rhythm","Set a daily goal and track your week. Export a backup before switching devices. Classic keeps its own library and schedule.")
    ]
    var body: some View {
        ScrollView {
            VStack(spacing:24) {
                Image(systemName:steps[index].0).font(.system(size:42)).foregroundStyle(iris)
                    .frame(width:102,height:102).background(iris.opacity(0.1),in:Circle()).padding(.top,24).id(index)
                HStack { ForEach(0..<steps.count,id:\.self) { i in
                    Capsule().fill(index == i ? iris : Color.secondary.opacity(0.25)).frame(width:i == index ? 30 : 8,height:8)
                }}.accessibilityLabel("Step \(index+1) of 4")
                VStack(spacing:12) {
                    Text(steps[index].1).font(.pop(24,"Bold"))
                    Text(steps[index].2).font(.pop(15)).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                }.multilineTextAlignment(.center).id(index).transition(.opacity)
                if hasBackup && (index == 0 || index == 3) {
                    Button("Preview Classic backup",action:openBackup).buttonStyle(Press())
                }
                Button(index == 3 ? "Try a starter deck" : "Continue") {
                    if index == 3 { finish(true) } else { withAnimation(reduced ? nil : .easeInOut) { index += 1 } }
                }.buttonStyle(Press())
                Button(index == 3 ? "Use my own cards" : "Skip guide") { finish(false) }.buttonStyle(.plain)
            }.padding(24)
        }.frame(idealWidth:480,idealHeight:575)
    }
}

struct Goal:View {
    let state:LibraryState
    let goal:Int
    @Environment(\.colorScheme) var mode
    @Environment(\.accessibilityReduceMotion) var reduced
    var body:some View {
        let fraction = min(1,CGFloat(state.today)/CGFloat(max(1,goal)))
        HStack(spacing:16) {
            ZStack {
                Circle().stroke(Ink(mode).fg.opacity(0.09),lineWidth:6)
                Circle().trim(from:0,to:max(0.002,fraction)).stroke(iris,style:StrokeStyle(lineWidth:6,lineCap:.round))
                    .rotationEffect(.degrees(-90)).animation(reduced ? nil : .easeInOut(duration:0.38),value:fraction)
                Text("\(Int(fraction*100))%").font(.pop(13,"Bold"))
            }.frame(width:56,height:56).padding(3)
            VStack(alignment:.leading,spacing:4) {
                Text("Today's goal: \(goal) reviews").font(.pop(15,"Bold"))
                HStack(spacing:13) {
                    Text("**\(state.streak)** day streak")
                    Text("Best **\(state.best)**")
                    Text("**\(state.minutes)** min today")
                }.font(.pop(12)).foregroundStyle(Ink(mode).muted).minimumScaleFactor(0.78)
            }
            Spacer(minLength:0)
        }.padding(.horizontal,18).padding(.vertical,16).modifier(Panel(radius:19))
    }
}

struct ActivityCharts:View {
    let state:LibraryState
    let stacked:Bool
    @Environment(\.colorScheme) var mode
    private var ink:Ink { Ink(mode) }
    private var total:Int { (0..<371).reduce(0) { $0 + (state.counts[$1] ?? 0) } }
    private func label(_ offset:Int) -> String {
        let date = StudyDay.start(StudyDay.key(Date())-offset)
        return offset > 300 ? date.formatted(.dateTime.month(.abbreviated).day().year()) : date.formatted(.dateTime.month(.abbreviated).day())
    }
    var body:some View {
        let layout = stacked ? AnyLayout(VStackLayout(spacing:18)) : AnyLayout(HStackLayout(spacing:18))
        layout {
            VStack(spacing:12) {
                HStack {
                    Caption("Weekly reviews")
                    Spacer()
                    Text("\(total)").font(.pop(20,"Bold")) + Text(" total").font(.pop(9,"Bold")).foregroundColor(ink.muted)
                }
                Canvas { context,size in
                    let values = (0..<53).reversed().map { i in
                        (0..<7).reduce(0) { $0 + (state.counts[7*i+$1] ?? 0) }
                    }
                    let maxValue = CGFloat(max(1,values.max() ?? 1))
                    for i in 0...2 {
                        let y = size.height*CGFloat(i)/3
                        var grid = Path()
                        grid.move(to:CGPoint(x:0,y:y)); grid.addLine(to:CGPoint(x:size.width,y:y))
                        context.stroke(grid,with:.color(ink.fg.opacity(0.1)),style:StrokeStyle(lineWidth:1,dash:[3,5]))
                    }
                    var line = Path()
                    for (index,n) in values.enumerated() {
                        let point = CGPoint(x:size.width*CGFloat(index)/52,y:size.height*(1-CGFloat(n)/maxValue))
                        if index == 0 { line.move(to:point) } else { line.addLine(to:point) }
                    }
                    context.stroke(line,with:.color(iris),style:StrokeStyle(lineWidth:2,lineJoin:.round))
                }.padding(.horizontal,5).padding(.vertical,6)
                HStack { Text(label(370)); Spacer(); Text(label(186)); Spacer(); Text("Today") }.font(.pop(8,"Bold")).foregroundStyle(ink.muted)
            }.padding(.vertical,17).padding(.horizontal,22).frame(maxWidth:.infinity).frame(height:183).modifier(Panel(radius:15))
            VStack(spacing:15) {
                HStack(spacing:6) {
                    Caption("Review activity")
                    Spacer(minLength:0)
                    Text("\(state.today) today  ·  \(state.streak) day streak  ·  \(total) reviews in 53 weeks").font(.pop(9)).foregroundStyle(ink.muted)
                }.lineLimit(1).minimumScaleFactor(0.7)
                Canvas { ctx,size in
                    let now = StudyDay.key(Date())
                    let row = (now+4)%7
                    let cell = min((size.height-18)/7,14)
                    let cols = min(53,max(1,Int((size.width-27)/cell)))
                    let start = now-row-(cols-1)*7
                    let blank = Color(rgb:mode == .dark ? 0x22252d : 0xe7ebf0)
                    for i in 0..<cols {
                        let sunday = start+i*7
                        let x = CGFloat(i)*cell+27
                        let date = StudyDay.start(sunday)
                        if Calendar.current.component(.day,from:date) <= 7 && i < cols-1 {
                            ctx.draw(Text(date.formatted(.dateTime.month(.abbreviated))).font(.pop(10)).foregroundColor(ink.muted),at:CGPoint(x:x,y:5),anchor:.leading)
                        }
                        for j in 0...6 {
                            let age = now-sunday-j
                            if age < 0 { continue }
                            let n = state.counts[age] ?? 0
                            let y = 18 + cell*CGFloat(j)
                            if i == 0 && j%2 == 1 {
                                ctx.draw(Text(["Mon","Wed","Fri"][j/2]).font(.pop(9)).foregroundColor(ink.muted),at:CGPoint(x:0,y:y+cell/2),anchor:.leading)
                            }
                            let rect = CGRect(x:x,y:y,width:cell-2.5,height:cell-2.5)
                            let shade = n == 0 ? blank : iris.opacity(min(1,0.35+Double(n)/55))
                            ctx.fill(Path(roundedRect:rect,cornerRadius:2.5),with:.color(shade))
                        }
                    }
                }
            }.padding(20).frame(maxWidth:.infinity).frame(height:183).modifier(Panel(radius:15))
        }
    }
}
