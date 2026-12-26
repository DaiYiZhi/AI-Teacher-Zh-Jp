"""Exercise real local models on a short synthesized Japanese utterance."""
from engine import ClassroomSpeech, DATA, ja_asr_backend, pcm_audio, reference_wav, zhja_asr_backend

text = "切手を二枚ください。"
audio = pcm_audio(reference_wav(text))
engine = ClassroomSpeech(DATA / "models")
result = engine.assess(text, audio)
ja_transcript = engine.transcribe(audio, "ja")
zhja_transcript = engine.transcribe(pcm_audio(reference_wav("東京は初めてなんです。", "ja", voice="jf_alpha")), "zhja")
if not result["recognizedText"] or not ja_transcript.strip() or not zhja_transcript.strip() or not result["phoneComparison"]["heard"]:
    raise SystemExit("Japanese speech inference returned no transcript or phonemes.")
print("Reference:", text)
print(f"JA ASR ({ja_asr_backend(DATA / 'models')}):", ja_transcript)
print(f"ZH-JA ASR ({zhja_asr_backend(DATA / 'models')}):", zhja_transcript)
print("Assess recognizedText:", result["recognizedText"])
print("Reference phonemes:", " ".join(result["phoneComparison"]["expected"]))
print("Recorded phonemes:", " ".join(result["phoneComparison"]["heard"]))
print("Practice match:", result["scores"]["pronScore"])

matched = engine.assess("切手", pcm_audio(reference_wav("切手")))
omitted = engine.assess("切手", pcm_audio(reference_wav("来て")))
missing_closure = any(edit["expected"] == "cl" and not edit["heard"]
                      for edit in omitted["phoneComparison"]["edits"])
if not missing_closure or matched["scores"]["pronScore"] <= omitted["scores"]["pronScore"]:
    raise SystemExit("Sokuon contrast failed: expected 切手 and 来て to be distinguished.")
print("Sokuon contrast: 切手 vs 来て", omitted["phoneComparison"]["edits"])

mandarin = pcm_audio(reference_wav("今天我们一起学习日语。", "zh"))
transcript = engine.transcribe(mandarin, "zh")
if not transcript.strip():
    raise SystemExit("Mandarin classroom voice returned no usable speech.")
print("Mandarin teacher:", transcript)

english = pcm_audio(reference_wav("A: Good morning.\nB: Welcome to the English class.", "en"))
transcript = engine.transcribe(english, "en")
if not transcript.strip():
    raise SystemExit("English classroom voice returned no usable speech.")
print("English dialogue:", transcript)
