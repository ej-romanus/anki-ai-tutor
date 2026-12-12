import SwiftUI

let lagoon = Color(red:0.03,green:0.48,blue:0.45)
let iris = Color(red:0.35,green:0.32,blue:0.85)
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
            .background(.regularMaterial,in:RoundedRectangle(cornerRadius:24,style:.continuous))
            .overlay(RoundedRectangle(cornerRadius:24).stroke(.white.opacity(0.24)))
            .shadow(color:Color.indigo.opacity(0.045),radius:14,y:6)
    }
}
struct Press: ButtonStyle {
    var color: Color = iris
    @Environment(\.isEnabled) var enabled
    @Environment(\.accessibilityReduceMotion) var reduced
    func makeBody(configuration:Configuration) -> some View {
        configuration.label.font(.headline).padding(.horizontal,18).padding(.vertical,13)
            .foregroundStyle(.white).background(color.gradient,in:Capsule())
            .scaleEffect(configuration.isPressed && !reduced ? 0.96 : 1)
            .animation(.easeOut(duration:0.14),value:configuration.isPressed)
            .opacity(enabled ? 1 : 0.45)
    }
}

// Normalised ridgelines keep the illustration legible at phone and desktop widths.
struct Horizon: View {
    @Environment(\.accessibilityReduceMotion) var reduced
    @State private var risen = false
    var body: some View {
        GeometryReader { g in
            let w = g.size.width, h = g.size.height
            ZStack {
                LinearGradient(colors:[Color(red:0.12,green:0.12,blue:0.35),iris,Color(red:0.93,green:0.62,blue:0.66)],startPoint:.leading,endPoint:.bottomTrailing)
                Circle().fill(LinearGradient(colors:[.white,Color.orange.opacity(0.8)],startPoint:.top,endPoint:.bottom))
                    .frame(width:min(w*0.23,115)).shadow(color:.orange.opacity(0.65),radius:32)
                    .position(x:w*0.81,y:h*(risen ? 0.38 : 0.74))
                ForEach(0..<4,id:\.self) { i in
                    Path { p in
                        let y = h*(0.48+CGFloat(i)*0.12)
                        p.move(to:CGPoint(x:0,y:h))
                        p.addLine(to:CGPoint(x:0,y:y))
                        p.addCurve(to:CGPoint(x:w,y:y-h*0.14),control1:CGPoint(x:w*0.48,y:y-h*0.55),control2:CGPoint(x:w*0.68,y:y+h*(i%2 == 0 ? 0.58 : 0.22)))
                        p.addLine(to:CGPoint(x:w,y:h))
                        p.closeSubpath()
                    }.fill([Color.indigo.opacity(0.42),iris,.indigo,Color(red:0.12,green:0.13,blue:0.36)][i])
                }
                LinearGradient(colors:[.black.opacity(0.36),.clear],startPoint:.leading,endPoint:.trailing)
            }
        }.clipped().accessibilityHidden(true)
        .onAppear { withAnimation(reduced ? nil : .easeOut(duration:0.8)) { risen = true } }
    }
}

struct Guide: View {
    let finish: (Bool)->Void
    @State private var index = 0
    @Environment(\.accessibilityReduceMotion) var reduced
    let steps = [
        ("square.stack.3d.up","Make a deck yours","Create a card, import a Socrates backup or open a tab-separated text file. Your new library lives on this device, even offline."),
        ("rectangle.on.rectangle","Recall before revealing","Choose Study on Today. Say or type your answer, then reveal the other side. Rate how hard it felt. Missed cards come back in five minutes."),
        ("bubble.left.and.bubble.right","Think with a tutor","Try Hint, send an attempt or go deeper. Offline mode gives simple cues. Connect an AI provider in Settings for a conversation."),
        ("chart.bar.fill","Find your rhythm","Set a daily goal and track your week. Export a backup before switching devices. Classic keeps its own library and schedule.")
    ]
    var body: some View {
        ScrollView {
            VStack(spacing:24) {
                Horizon().frame(height:165).overlay(Image(systemName:steps[index].0).font(.system(size:46)).foregroundStyle(.white).padding(22).background(.white.opacity(0.15),in:Circle())).clipShape(RoundedRectangle(cornerRadius:26))
                HStack { ForEach(0..<steps.count,id:\.self) { i in
                    Capsule().fill(index == i ? iris : Color.secondary.opacity(0.25)).frame(width:i == index ? 30 : 8,height:8)
                }}.accessibilityLabel("Step \(index+1) of 4")
                VStack(spacing:12) {
                    Text(steps[index].1).font(.largeTitle.bold())
                    Text(steps[index].2).font(.title3).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                }.multilineTextAlignment(.center).id(index).transition(.opacity)
                Button(index == 3 ? "Try a starter deck" : "Continue") {
                    if index == 3 { finish(true) } else { withAnimation(reduced ? nil : .easeInOut) { index += 1 } }
                }.buttonStyle(Press())
                Button(index == 3 ? "Use my own cards" : "Skip guide") { finish(false) }.buttonStyle(.plain)
            }.padding(24)
        }.frame(idealWidth:480,idealHeight:575)
    }
}
