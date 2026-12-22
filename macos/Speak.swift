import AVFoundation
import Foundation

struct Request: Decodable {
  let id: String
  let text: String
  let voice: String?
  let rate: Float?
}

struct Response: Encodable {
  let id: String
  let sampleRate: Int?
  let pcmBase64: String?
  let error: String?
}

let synth = AVSpeechSynthesizer()
let allVoices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix("en") || $0.language.hasPrefix("fr") }

func findVoice(_ name: String?) -> AVSpeechSynthesisVoice? {
  let wanted = (name ?? "Daniel").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  if let exact = allVoices.first(where: { $0.name.lowercased() == wanted }) { return exact }
  if let partial = allVoices.first(where: { $0.name.lowercased().hasPrefix(wanted) }) { return partial }
  return AVSpeechSynthesisVoice(language: "en-GB") ?? AVSpeechSynthesisVoice(language: "en-US")
}

func pcm16Data(from buffer: AVAudioPCMBuffer) -> Data {
  let frameCount = Int(buffer.frameLength)
  guard frameCount > 0 else { return Data() }
  if let int16Ptr = buffer.int16ChannelData?[0] {
    return Data(bytes: int16Ptr, count: frameCount * 2)
  }
  if let floatPtr = buffer.floatChannelData?[0] {
    var out = Data(count: frameCount * 2)
    out.withUnsafeMutableBytes { raw in
      let dst = raw.bindMemory(to: Int16.self)
      for i in 0..<frameCount {
        let clamped = max(-1.0, min(1.0, floatPtr[i]))
        dst[i] = Int16(clamped * 32767.0)
      }
    }
    return out
  }
  return Data()
}

func synthesize(_ req: Request) -> Response {
  let utterance = AVSpeechUtterance(string: req.text)
  utterance.voice = findVoice(req.voice)
  utterance.rate = req.rate ?? 0.53
  utterance.preUtteranceDelay = 0
  utterance.postUtteranceDelay = 0

  var pcm = Data()
  var sampleRate = 22050
  let done = DispatchSemaphore(value: 0)
  var finished = false

  synth.write(utterance) { audioBuffer in
    guard let pcmBuf = audioBuffer as? AVAudioPCMBuffer else { return }
    if pcmBuf.frameLength == 0 {
      if !finished { finished = true; done.signal() }
      return
    }
    sampleRate = Int(pcmBuf.format.sampleRate)
    pcm.append(pcm16Data(from: pcmBuf))
  }

  let waitResult = done.wait(timeout: .now() + 12.0)
  if waitResult == .timedOut || pcm.isEmpty {
    synth.stopSpeaking(at: .immediate)
    return Response(id: req.id, sampleRate: nil, pcmBase64: nil, error: "TTS timed out")
  }
  return Response(id: req.id, sampleRate: sampleRate, pcmBase64: pcm.base64EncodedString(), error: nil)
}

// Run stdin worker on a background queue while RunLoop.main pumps AVSpeechSynthesizer callbacks
DispatchQueue.global(qos: .userInteractive).async {
  _ = synthesize(Request(id: "warmup", text: "Hi", voice: "Daniel", rate: 0.53))
  FileHandle.standardOutput.write("{\"ready\":true}\n".data(using: .utf8)!)

  let decoder = JSONDecoder()
  let encoder = JSONEncoder()
  while let line = readLine() {
    guard let data = line.data(using: .utf8),
          let req = try? decoder.decode(Request.self, from: data) else { continue }
    let res = synthesize(req)
    if let out = try? encoder.encode(res) {
      FileHandle.standardOutput.write(out)
      FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    }
  }
  exit(0)
}

RunLoop.main.run()
