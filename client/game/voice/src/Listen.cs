// Windows x64, whisper.cpp b5907. Private pipes only. Reads signed mono PCM at 16 kHz.
// Compile from the voice directory with Framework64\v4.0.30319\csc.exe /platform:x64 /out:gpu\Listen.exe src\Listen.cs
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
class Listen {
    const string Lib="whisper.dll";
    const CallingConvention C=CallingConvention.Cdecl;
    // include/whisper.h, whisper_full_params. C++ bool is one byte. The struct
    // is passed by value, so refuse a mismatched native build before calling it.
    [StructLayout(LayoutKind.Sequential)]
    struct Params {
        public int strategy, threads, maxContext, offset, duration;
        public byte translate, noContext, noTimestamps, singleSegment, printSpecial, printProgress, printRealtime, printTimestamps;
        public byte tokenTimestamps;
        public float pt, ptSum;
        public int maxLen;
        public byte splitOnWord;
        public int maxTokens;
        public byte debug;
        public int audioContext;
        public byte diarize;
        public IntPtr suppressRegex, prompt;
        public byte carryPrompt;
        public IntPtr promptTokens;
        public int nPrompt;
        public IntPtr language;
        public byte detectLanguage, suppressBlank, suppressNonSpeech;
        public float temperature, initialTimestamp, lengthPenalty, temperatureInc, entropy, logProb, noSpeech;
        public int bestOf, beamSize;
        public float patience;
        public IntPtr segment, segmentData, progress, progressData, encoder, encoderData, abort, abortData, filter, filterData;
        public IntPtr grammarRules;
        public UIntPtr rules, startRule;
        public float grammarPenalty;
        public byte vad;
        public IntPtr vadModel;
        public float threshold;
        public int minSpeech, minSilence;
        public float maxSpeech;
        public int pad;
        public float overlap;
    }
    [DllImport("ggml.dll",CallingConvention=C)] static extern void ggml_backend_load_all();
    [DllImport(Lib,CallingConvention=C)] static extern IntPtr whisper_init_from_file(string path);
    [DllImport(Lib,CallingConvention=C)] static extern void whisper_free(IntPtr ctx);
    [DllImport(Lib,CallingConvention=C)] static extern Params whisper_full_default_params(int strategy);
    [DllImport(Lib,CallingConvention=C)] static extern int whisper_full(IntPtr ctx, Params p, float[] samples, int n);
    [DllImport(Lib,CallingConvention=C)] static extern int whisper_full_n_segments(IntPtr ctx);
    [DllImport(Lib,CallingConvention=C)] static extern float whisper_full_get_segment_no_speech_prob(IntPtr ctx, int i);
    [DllImport(Lib,CallingConvention=C)] static extern IntPtr whisper_full_get_segment_text(IntPtr ctx, int i);
    static void Main(string[] args){
        Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
        using(var sha=SHA256.Create())
        using(var file=File.OpenRead(Lib))
            if(BitConverter.ToString(sha.ComputeHash(file)).Replace("-","")!="C7D9775804955884E1A12BB2CDEFB92D66150E5DDD15FEE9D665737CC380C842")throw new InvalidDataException("Wrong library version");
        ggml_backend_load_all();
        var p=whisper_full_default_params(1);
        if(p.strategy!=1 || p.beamSize!=5 || Marshal.PtrToStringAnsi(p.language)!="en")throw new InvalidDataException("Unexpected ABI");
        p.threads=4;
        p.noContext=1;
        p.printProgress=p.printRealtime=p.printTimestamps=0;
        // A longer vocabulary list was turning quiet clips into bogus material requests.
        if (args.Length == 1 && System.Text.RegularExpressions.Regex.IsMatch(args[0],"^[a-zA-Z0-9_]{3,16}$"))
            p.prompt=Marshal.StringToHGlobalAnsi(args[0]+".");
        var ctx=whisper_init_from_file("ggml-large-v3-turbo.bin");
        if(ctx==IntPtr.Zero)throw new InvalidOperationException("Cannot load Whisper");
        try{
            var input=new BinaryReader(Console.OpenStandardInput());
            var output=new BinaryWriter(Console.OpenStandardOutput());
            output.Write(0);output.Flush();
            for(;;){
                int size;
                try{size=input.ReadInt32();}catch(EndOfStreamException){break;}
                if(size<32000||size>420000||size%2!=0)break;
                var pcm=input.ReadBytes(size);
                if(pcm.Length!=size)break;
                var samples=new float[size/2];
                for(int i=0;i<samples.Length;i++)samples[i]=BitConverter.ToInt16(pcm,i*2)/32768f;
                if(whisper_full(ctx,p,samples,samples.Length)!=0)throw new InvalidOperationException("Whisper inference failed");
                var text=new MemoryStream();
                int n=whisper_full_n_segments(ctx);
                for(int i=0;i<n;i++){
                    if(whisper_full_get_segment_no_speech_prob(ctx,i)>0.75f)continue;
                    IntPtr seg=whisper_full_get_segment_text(ctx,i);
                    for(int j=0;text.Length<32000;j++){
                        byte b=Marshal.ReadByte(seg,j);
                        if(b==0)break;
                        text.WriteByte(b);
                    }
                }
                output.Write((int)text.Length);output.Write(text.ToArray());output.Flush();
            }
        }finally{whisper_free(ctx);Marshal.FreeHGlobal(p.prompt);}
    }
}
