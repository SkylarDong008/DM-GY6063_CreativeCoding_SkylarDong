import Foundation
import ScreenCaptureKit
import CoreMedia
func fail(_ msg:String) -> Never {
    FileHandle.standardError.write(Data((msg+"\n").utf8))
    exit(1)
}
final class Sink: NSObject, SCStreamOutput, SCStreamDelegate {
    func stream(_ stream: SCStream, didStopWithError error: Error) { fail(error.localizedDescription) }
    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid,
              let desc = sampleBuffer.formatDescription?.audioStreamBasicDescription,
              desc.mSampleRate == 48000, desc.mChannelsPerFrame == 1, desc.mBitsPerChannel == 32,
              desc.mFormatFlags & kAudioFormatFlagIsFloat != 0,
              let buffer = sampleBuffer.dataBuffer else {return}
        var data = Data(count:buffer.dataLength)
        let n = data.count
        guard n>0 else{return}
        let result = data.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(buffer, atOffset:0,dataLength:n,destination:$0.baseAddress!) }
        if result == noErr {FileHandle.standardOutput.write(data)}
    }
}
@main struct Audio {
 static func main() async {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:false)
        let apps = content.applications.filter{$0.bundleIdentifier=="com.pioneerdj.rekordboxdj"}
        guard !apps.isEmpty, let display=content.displays.first else {fail("Open rekordbox 7 first")}
        let filter=SCContentFilter(display:display,including:apps,exceptingWindows:[])
        let config=SCStreamConfiguration()
        config.capturesAudio=true; config.sampleRate=48000; config.channelCount=1
        config.width=16;config.height=16
        let sink=Sink()
        let stream=SCStream(filter:filter,configuration:config,delegate:sink)
        try stream.addStreamOutput(sink,type:.audio,sampleHandlerQueue:DispatchQueue(label:"audio"))
        try await stream.startCapture()
        while true {try await Task.sleep(nanoseconds:1_000_000_000)}
    } catch {fail(error.localizedDescription)}
 }
}
