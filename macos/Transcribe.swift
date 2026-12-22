import Foundation
import AVFoundation
import NaturalLanguage
import Speech

// Accept mono, 16 kHz, signed little-endian PCM via stdin. No audio files.
// Argument: one locale, or several separated by commas ("fr_FR,en_US") to detect which one was spoken.
// Prints {"text","lang","candidates","weighed"}; "weighed" lists the languages compared.
struct Candidate: Encodable {
  let lang: String
  let text: String
  let confidence: Double
  let score: Double
}
struct Output: Encodable {
  let text: String
  let lang: String
  let candidates: [Candidate]
  let weighed: [String]
}

@main struct Transcribe {
  static func main() async {
    do {
      let data = FileHandle.standardInput.readDataToEndOfFile()
      guard data.count >= 3200, data.count <= 32_000 * 50, data.count % 2 == 0 else { exit(2) }
      let names = (CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "en_US").split(separator: ",").map(String.init)
      let found = await withTaskGroup(of: Candidate?.self) { group in
        for name in names { group.addTask { try? await transcribe(data, name, names) } }
        var all: [Candidate] = []
        for await one in group { if let one { all.append(one) } }
        return all.sorted { $0.score > $1.score }
      }
      guard let best = found.first else { exit(3) }
      let out = Output(text: best.text, lang: best.lang, candidates: found, weighed: names.map { String($0.prefix(2)) })
      FileHandle.standardOutput.write(try JSONEncoder().encode(out))
    } catch { exit(3) }
  }

  static func transcribe(_ data: Data, _ name: String, _ names: [String]) async throws -> Candidate {
    let module = SpeechTranscriber(locale: Locale(identifier: name), transcriptionOptions: [], reportingOptions: [], attributeOptions: [.transcriptionConfidence])
    // First use of a language downloads its on-device model.
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
      try await request.downloadAndInstall()
    }
    let analyzer = SpeechAnalyzer(modules: [module])
    let fmt = AVAudioFormat(commonFormat:.pcmFormatInt16,sampleRate:16000,channels:1,interleaved:false)!
    let n = AVAudioFrameCount(data.count / 2)
    guard let audio = AVAudioPCMBuffer(pcmFormat:fmt,frameCapacity:n) else { throw CancellationError() }
    audio.frameLength = n
    _ = data.copyBytes(to: UnsafeMutableBufferPointer(start:audio.int16ChannelData![0],count:Int(n)))
    let converter = try await AnalyzerInputConverter.converter(compatibleWith:[module])
    let parts = try converter.convert(audio,at:nil) + converter.flush()
    let stream = AsyncStream<AnalyzerInput> { c in
      for part in parts { c.yield(part) }
      c.finish()
    }
    async let output = collect(module)
    if let last = try await analyzer.analyzeSequence(stream) {
      try await analyzer.finalizeAndFinish(through:last)
    } else {
      try await analyzer.finalizeAndFinishThroughEndOfInput()
    }
    let (text, confidence) = try await output
    let lang = String(name.prefix(2))
    // The wrong model produces unsure words that rarely form a sentence in its own language, so weigh both signals.
    let score = text.isEmpty ? 0 : names.count > 1 ? confidence * (0.5 + 0.5 * likelihood(text, lang, among: names)) : confidence
    return Candidate(lang: lang, text: text, confidence: confidence, score: score)
  }

  static func likelihood(_ text: String, _ lang: String, among names: [String]) -> Double {
    let recognizer = NLLanguageRecognizer()
    recognizer.languageConstraints = names.map { NLLanguage(rawValue: String($0.prefix(2))) }
    recognizer.processString(text)
    return recognizer.languageHypotheses(withMaximum: names.count)[NLLanguage(rawValue: lang)] ?? 0
  }

  static func collect(_ module: SpeechTranscriber) async throws -> (String, Double) {
    var text = "", total = 0.0, weight = 0.0
    for try await item in module.results where item.isFinal {
      text += String(item.text.characters)
      for run in item.text.runs {
        guard let c = run.transcriptionConfidence else { continue }
        let size = Double(item.text[run.range].characters.count)
        total += c * size; weight += size
      }
    }
    return (text.trimmingCharacters(in:.whitespacesAndNewlines), weight > 0 ? total / weight : 0)
  }
}
