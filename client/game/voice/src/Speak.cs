using System;
using System.IO;
using System.Speech.Synthesis;
using System.Speech.AudioFormat;
using System.Text;

class Speak {
    static void Main() {
        string words = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8).ReadToEnd().Trim();
        if (words.Length == 0 || words.Length > 320) return;
        using (var audio = new MemoryStream())
        using (var speech = new SpeechSynthesizer()) {
            foreach (var v in speech.GetInstalledVoices()) {
                if (v.Enabled && v.VoiceInfo.Culture.Name == "en-GB") {
                    speech.SelectVoice(v.VoiceInfo.Name);
                    break;
                }
            }
            speech.SetOutputToAudioStream(audio, new SpeechAudioFormatInfo(48000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
            speech.Speak(words);
            var bytes = audio.ToArray();
            Console.OpenStandardOutput().Write(bytes, 0, bytes.Length);
        }
    }
}
