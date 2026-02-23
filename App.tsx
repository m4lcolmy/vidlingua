
import React, { useState, useRef, useCallback } from 'react';
import { Upload, Settings, Play, Pause, RotateCcw, Languages, MonitorPlay, XCircle, Globe, Cpu, CloudLightning } from 'lucide-react';
import { GoogleGenAI, Type } from "@google/genai";
import { Button } from './components/Button';
import { SubtitleOverlay } from './components/SubtitleOverlay';
import { ProgressBar } from './components/ProgressBar';
import { AppState, WorkerStatus, SubtitleSegment, WorkerMessage } from './types';
import { SUPPORTED_LANGUAGES, NATIVE_LANGUAGES, MODEL_OPTIONS } from './constants';
import { createWorker } from './services/worker';
import { createTranslationWorker } from './services/translationWorker';

export default function App() {
  // --- State ---
  const [appState, setAppState] = useState<AppState>(AppState.SETUP);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus>(WorkerStatus.IDLE);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Configuration
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [targetLang, setTargetLang] = useState('ar');
  const [nativeLang, setNativeLang] = useState('en');
  const [modelSize, setModelSize] = useState<'tiny' | 'base' | 'small'>('base');

  // "Processing Mode": true = Cloud (Gemini), false = Local (WebGPU)
  const [useCloudAI, setUseCloudAI] = useState(false);
  const [wordLimit, setWordLimit] = useState(7); // Default 7 words
  const [isTranslationModelReady, setIsTranslationModelReady] = useState(false);
  const [translationModelProgress, setTranslationModelProgress] = useState(0);

  // Player State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [showSettings, setShowSettings] = useState(false);

  // Data
  const [subtitles, setSubtitles] = useState<SubtitleSegment[]>([]);

  // Translation Cache (Using Ref for synchronous access in async loops)
  const translationCache = useRef<Map<string, string>>(new Map());

  // Refs
  const videoRef = useRef<HTMLVideoElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const translationWorkerRef = useRef<Worker | null>(null);
  const wasPlayingRef = useRef(false);

  // --- Worker Management (Local) ---

  const initWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;

    const worker = createWorker();

    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const { type, payload } = e.data;

      switch (type) {
        case 'STATUS':
          setWorkerStatus(payload as WorkerStatus);
          if (payload === 'COMPLETED') setProgress(100);
          break;
        case 'PROGRESS':
          setProgress(payload.percent || 0);
          break;
        case 'RESULT':
          setSubtitles(payload);
          break;
        case 'ERROR':
          setWorkerStatus(WorkerStatus.ERROR);
          setError(payload);
          break;
      }
    };

    workerRef.current = worker;
    return worker;
  }, []);

  const terminateWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.postMessage({ type: 'ABORT' });
      setTimeout(() => {
        workerRef.current?.terminate();
        workerRef.current = null;
        setWorkerStatus(WorkerStatus.CANCELLED);
        setProgress(0);
      }, 100);
    }
  }, []);

  // --- Translation Worker ---

  const initTranslationWorker = useCallback(() => {
    if (translationWorkerRef.current) return;

    const worker = createTranslationWorker();
    worker.onmessage = (e) => {
      const { type, payload } = e.data;
      if (type === 'STATUS' && payload === 'READY') {
        setIsTranslationModelReady(true);
        setTranslationModelProgress(100);
      } else if (type === 'PROGRESS') {
        setTranslationModelProgress(payload.percent);
      } else if (type === 'RESULT') {
        translationCache.current.set(payload.original, payload.translation);
      }
    };
    translationWorkerRef.current = worker;
  }, []);

  const downloadTranslationModel = () => {
    initTranslationWorker();
    translationWorkerRef.current?.postMessage({ type: 'INIT' });
  };

  // --- Helpers ---

  const extractAudioData = async (file: File): Promise<Float32Array> => {
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({
      sampleRate: 16000 // Whisper expects 16kHz
    });
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
    return audioBuffer.getChannelData(0); // Use first channel (mono)
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        // Remove "data:audio/mp3;base64," prefix
        const base64 = result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = error => reject(error);
    });
  };

  // --- Handlers ---

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setVideoUrl(URL.createObjectURL(file));
    }
  };

  const startLocalTranscription = async () => {
    if (!selectedFile) return;

    const worker = initWorker();
    try {
      setWorkerStatus(WorkerStatus.DECODING);
      // Yield to UI
      await new Promise(r => setTimeout(r, 100));

      const audioData = await extractAudioData(selectedFile);

      worker.postMessage({
        type: 'START',
        data: {
          audio: audioData,
          config: {
            language: targetLang,
            modelSize: modelSize
          }
        }
      }, [audioData.buffer]);

    } catch (err: any) {
      console.error("Local processing failed:", err);
      setError("Failed to process audio locally. Try Cloud mode.");
      setWorkerStatus(WorkerStatus.ERROR);
    }
  };

  const startCloudTranscription = async () => {
    if (!selectedFile) return;

    try {
      setWorkerStatus(WorkerStatus.DECODING);
      const base64Audio = await fileToBase64(selectedFile);

      setWorkerStatus(WorkerStatus.TRANSCRIBING);
      setProgress(50); // Indeterminate progress

      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

      // Enhanced Prompt for better timing
      const prompt = `
            Transcribe the audio into ${targetLang} subtitles.
            Rules:
            1. Return a JSON array of objects: [{ "start": number, "end": number, "text": string }].
            2. "start" and "end" must be in seconds.
            3. Split subtitles into SHORT, natural phrases (max ${wordLimit} words) to ensure good video synchronization.
            4. Do not overlap timestamps.
            5. Ensure 'end' time is always greater than 'start'.
        `;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: {
          parts: [
            { inlineData: { mimeType: selectedFile.type || 'audio/mp3', data: base64Audio } },
            { text: prompt }
          ]
        },
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                start: { type: Type.NUMBER },
                end: { type: Type.NUMBER },
                text: { type: Type.STRING }
              }
            }
          }
        }
      });

      const resultText = response.text;
      if (!resultText) throw new Error("Empty response from Gemini");

      const cleanText = resultText.replace(/```json/g, '').replace(/```/g, '').trim();
      let segments = JSON.parse(cleanText);

      // Post-process segments to fix potential timing issues
      segments = segments.sort((a: any, b: any) => a.start - b.start);

      const formattedSegments = segments.map((s: any, i: number) => ({
        id: i,
        start: s.start,
        end: Math.max(s.end, s.start + 0.5), // Ensure min duration
        text: s.text
      }));

      setSubtitles(formattedSegments);
      setWorkerStatus(WorkerStatus.COMPLETED);
      setProgress(100);

    } catch (err: any) {
      console.error("Cloud transcription failed:", err);
      setError("Cloud transcription failed. Please check your API Key or try Local mode.");
      setWorkerStatus(WorkerStatus.ERROR);
    }
  };

  const handleStart = async () => {
    if (!selectedFile) return;

    setAppState(AppState.PLAYING);
    setError(null);
    setSubtitles([]);

    if (useCloudAI) {
      await startCloudTranscription();
    } else {
      await startLocalTranscription();
    }
  };

  const handleCancelTranscription = () => {
    if (useCloudAI) {
      setWorkerStatus(WorkerStatus.CANCELLED);
    } else {
      terminateWorker();
    }
  };

  const handleReconfigure = () => {
    if (videoRef.current) videoRef.current.pause();
    setIsPlaying(false);
    terminateWorker();
    setSubtitles([]);
    // We do NOT clear selectedFile, so user can re-config easily
    setAppState(AppState.SETUP);
    setShowSettings(false);
  };

  // --- Video Logic ---

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
    } else {
      videoRef.current.pause();
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleHoverStart = () => {
    if (videoRef.current) {
      wasPlayingRef.current = !videoRef.current.paused;
      if (wasPlayingRef.current) {
        videoRef.current.pause();
        setIsPlaying(false);
      }
    }
  };

  const handleHoverEnd = () => {
    if (videoRef.current && wasPlayingRef.current) {
      videoRef.current.play().catch(() => { });
      setIsPlaying(true);
    }
  };

  // --- Translation Service ---

  const fetchTranslation = async (word: string): Promise<string> => {
    // Check cache first
    if (translationCache.current.has(word)) {
      return translationCache.current.get(word)!;
    }

    try {
      // Priority: Offline Worker > Cloud API
      if (isTranslationModelReady) {
        // Async request to worker
        return new Promise((resolve) => {
          const checkCache = setInterval(() => {
            if (translationCache.current.has(word)) {
              clearInterval(checkCache);
              resolve(translationCache.current.get(word)!);
            }
          }, 100);

          // Timeout 5s
          setTimeout(() => {
            clearInterval(checkCache);
            resolve("...");
          }, 5000);

          translationWorkerRef.current?.postMessage({
            type: 'TRANSLATE',
            data: { text: word, srcLang: targetLang, tgtLang: nativeLang }
          });
        });
      }

      // Fallback to Cloud if not ready and in Cloud Mode
      if (!useCloudAI && !isTranslationModelReady) {
        return "Download Model";
      }

      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `Translate word "${word}" from ${targetLang} to ${nativeLang}. Output ONLY the translation.`,
      });

      const translation = response.text.trim();
      translationCache.current.set(word, translation);
      return translation;

    } catch (e) {
      return "Error";
    }
  };

  const translateWord = useCallback(async (word: string): Promise<string> => {
    return await fetchTranslation(word);
  }, [targetLang, nativeLang, useCloudAI, isTranslationModelReady]);

  const prefetchWords = useCallback((words: string[]) => {
    // Fire and forget translation requests for words not in cache
    // We use a simple loop. Gemini 2.5 Flash has high throughput.
    // Realistically we should batch this, but for single sentence words it's fine.
    words.forEach(word => {
      if (!translationCache.current.has(word)) {
        fetchTranslation(word).catch(console.error);
      }
    });
  }, [targetLang, nativeLang, useCloudAI, isTranslationModelReady]);

  // --- Render ---

  if (appState === AppState.SETUP) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-gray-900 via-black to-gray-900 p-4 font-sans">
        <div className="max-w-4xl w-full bg-gray-900/80 backdrop-blur-2xl border border-gray-800 rounded-3xl p-8 shadow-2xl relative overflow-hidden">

          {/* Decorative background elements */}
          <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500" />
          <div className="absolute -top-20 -right-20 w-64 h-64 bg-indigo-600/20 rounded-full blur-3xl" />

          <div className="text-center mb-10 relative z-10">
            <h1 className="text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-white to-gray-400 mb-3 tracking-tight">
              VidLingua
            </h1>
            <p className="text-gray-400 text-lg">Immersive Video Language Learning</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">

            {/* Left: Upload (5 cols) */}
            <div className="lg:col-span-5 flex flex-col gap-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="bg-indigo-600 text-white text-xs font-bold px-2 py-0.5 rounded">STEP 1</span>
                <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wider">Upload Video</h2>
              </div>

              <div className="flex-1 border-2 border-dashed border-gray-700 bg-gray-800/30 rounded-2xl p-8 text-center hover:border-indigo-500/50 hover:bg-gray-800/50 transition-all group flex flex-col items-center justify-center min-h-[280px] cursor-pointer relative overflow-hidden">
                <input
                  type="file"
                  accept="video/*"
                  onChange={handleFileSelect}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                />

                {selectedFile ? (
                  <div className="text-indigo-400 font-medium flex flex-col items-center animate-in zoom-in-95 duration-300">
                    <div className="w-16 h-16 bg-indigo-500/20 rounded-full flex items-center justify-center mb-4">
                      <MonitorPlay size={32} />
                    </div>
                    <span className="max-w-[200px] truncate text-lg text-white">{selectedFile.name}</span>
                    <span className="text-sm text-gray-500 mt-1">{(selectedFile.size / 1024 / 1024).toFixed(1)} MB</span>
                    <button className="mt-4 text-xs text-indigo-400 hover:text-indigo-300 underline z-20 relative">Change Video</button>
                  </div>
                ) : (
                  <>
                    <div className="w-16 h-16 bg-gray-700/50 rounded-full flex items-center justify-center mb-4 group-hover:bg-indigo-500/20 group-hover:scale-110 transition-all">
                      <Upload size={28} className="text-gray-400 group-hover:text-indigo-400" />
                    </div>
                    <span className="text-gray-200 font-medium text-lg">Drop video here</span>
                    <span className="text-sm text-gray-500 mt-2">or click to browse</span>
                  </>
                )}
              </div>
            </div>

            {/* Right: Config (7 cols) */}
            <div className="lg:col-span-7 flex flex-col gap-6">
              <div className="flex items-center gap-2 mb-2">
                <span className="bg-indigo-600 text-white text-xs font-bold px-2 py-0.5 rounded">STEP 2</span>
                <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wider">Configure AI</h2>
              </div>

              <div className="bg-gray-800/30 rounded-2xl p-6 border border-gray-700/50 space-y-6">

                {/* Processing Mode Toggle */}
                <div>
                  <label className="block text-xs font-medium text-gray-500 uppercase tracking-wider mb-3">Processing Mode</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => setUseCloudAI(false)}
                      className={`flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all ${!useCloudAI ? 'border-indigo-500 bg-indigo-500/10 text-white' : 'border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600'}`}
                    >
                      <Cpu size={20} className="mb-2" />
                      <span className="font-bold text-sm">Local AI</span>
                      <span className="text-[10px] opacity-60 mt-1">Private • Offline • Slower</span>
                    </button>
                    <button
                      onClick={() => setUseCloudAI(true)}
                      className={`flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all ${useCloudAI ? 'border-indigo-500 bg-indigo-500/10 text-white' : 'border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600'}`}
                    >
                      <CloudLightning size={20} className="mb-2" />
                      <span className="font-bold text-sm">Cloud AI</span>
                      <span className="text-[10px] opacity-60 mt-1">Fast • Online • Accurate</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1.5">Video Language</label>
                    <div className="relative group">
                      <select
                        value={targetLang}
                        onChange={(e) => setTargetLang(e.target.value)}
                        className="w-full bg-gray-900/50 border border-gray-600 rounded-lg px-3 py-2.5 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 appearance-none transition-colors"
                      >
                        {SUPPORTED_LANGUAGES.map(lang => (
                          <option key={lang.code} value={lang.code}>{lang.name}</option>
                        ))}
                      </select>
                      <Languages className="absolute right-3 top-3 text-gray-500 pointer-events-none group-hover:text-indigo-400 transition-colors" size={16} />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1.5">Your Language</label>
                    <div className="relative group">
                      <select
                        value={nativeLang}
                        onChange={(e) => setNativeLang(e.target.value)}
                        className="w-full bg-gray-900/50 border border-gray-600 rounded-lg px-3 py-2.5 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 appearance-none transition-colors"
                      >
                        {NATIVE_LANGUAGES.map(lang => (
                          <option key={lang.code} value={lang.code}>{lang.name}</option>
                        ))}
                      </select>
                      <Globe className="absolute right-3 top-3 text-gray-500 pointer-events-none group-hover:text-indigo-400 transition-colors" size={16} />
                    </div>
                  </div>
                </div>

                {/* Model Size - ONLY VISIBLE IN LOCAL MODE */}
                {!useCloudAI && (
                  <div className="animate-in fade-in slide-in-from-top-2">
                    <label className="block text-xs font-medium text-gray-400 mb-1.5 flex justify-between">
                      <span>Transcription Model</span>
                      <span className="text-indigo-400">WebGPU</span>
                    </label>
                    <select
                      value={modelSize}
                      onChange={(e) => setModelSize(e.target.value as any)}
                      className="w-full bg-gray-900/50 border border-gray-600 rounded-lg px-3 py-2.5 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 appearance-none"
                    >
                      {MODEL_OPTIONS.map(opt => (
                        <option key={opt.id} value={opt.id}>{opt.name}</option>
                      ))}
                    </select>
                    <p className="text-[10px] text-gray-500 mt-1.5">
                      'Tiny' is fastest. 'Small' is most accurate but requires ~2GB VRAM.
                    </p>
                  </div>
                )}

                {/* Word Limit Slider */}
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1.5 flex justify-between">
                    <span>Subtitle Length</span>
                    <span className="text-indigo-400">{wordLimit} words</span>
                  </label>
                  <input
                    type="range"
                    min="3"
                    max="15"
                    value={wordLimit}
                    onChange={(e) => setWordLimit(parseInt(e.target.value))}
                    className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    Max words per subtitle segment.
                  </p>
                </div>

                {/* Offline Translation Model Download - ALWAYS VISIBLE */}
                <div className="pt-4 border-t border-gray-700/50">
                  <div className="flex justify-between items-center mb-2">
                    <label className="text-xs font-medium text-gray-400 uppercase tracking-wider">Offline Translation</label>
                    {isTranslationModelReady ? (
                      <span className="text-xs text-green-400 font-bold flex items-center gap-1">
                        <CloudLightning size={12} /> Ready
                      </span>
                    ) : (
                      <span className="text-xs text-gray-500">Not Loaded</span>
                    )}
                  </div>

                  {!isTranslationModelReady && (
                    <Button
                      size="sm"
                      className="w-full text-xs"
                      onClick={downloadTranslationModel}
                      disabled={translationModelProgress > 0}
                    >
                      {translationModelProgress > 0
                        ? `Downloading Model... ${Math.round(translationModelProgress)}%`
                        : 'Download Translation Model (~300MB)'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Action */}
          <div className="mt-8">
            <Button
              size="lg"
              className="w-full h-14 text-lg font-bold shadow-lg shadow-indigo-900/20 hover:shadow-indigo-500/30 transition-all transform hover:-translate-y-0.5"
              onClick={handleStart}
              disabled={!selectedFile}
            >
              {selectedFile ? 'Start Learning Journey' : 'Upload a Video to Begin'}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen bg-black overflow-hidden group select-none">

      <ProgressBar
        status={workerStatus}
        progress={progress}
        onCancel={handleCancelTranscription}
      />

      <div className="relative w-full h-full flex items-center justify-center">
        {videoUrl && (
          <video
            ref={videoRef}
            src={videoUrl}
            className="w-full h-full object-contain"
            playsInline
            onTimeUpdate={handleTimeUpdate}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onClick={togglePlay}
          />
        )}

        <SubtitleOverlay
          currentTime={currentTime}
          subtitles={subtitles}
          isRTL={targetLang === 'ar'}
          onHoverStart={handleHoverStart}
          onHoverEnd={handleHoverEnd}
          onTranslateWord={translateWord}
          onPrefetch={prefetchWords}
        />
      </div>

      {/* Controls Overlay */}
      <div className="absolute bottom-0 left-0 right-0 p-6 bg-gradient-to-t from-black/90 via-black/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col gap-4">

        {/* Progress Bar */}
        <div
          className="w-full bg-white/20 h-1.5 rounded-full cursor-pointer relative hover:h-2.5 transition-all group/timeline"
          onClick={(e) => {
            if (videoRef.current) {
              const rect = e.currentTarget.getBoundingClientRect();
              const pos = (e.clientX - rect.left) / rect.width;
              videoRef.current.currentTime = pos * videoRef.current.duration;
            }
          }}
        >
          <div
            className="absolute h-full bg-indigo-500 rounded-full shadow-[0_0_10px_rgba(99,102,241,0.5)]"
            style={{ width: `${videoRef.current ? (currentTime / videoRef.current.duration) * 100 : 0}%` }}
          >
            <div className="absolute right-0 top-1/2 transform -translate-y-1/2 w-3 h-3 bg-white rounded-full opacity-0 group-hover/timeline:opacity-100 shadow-sm" />
          </div>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-6">
            <button onClick={togglePlay} className="text-white hover:text-indigo-400 transition-transform hover:scale-110">
              {isPlaying ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" />}
            </button>

            <div className="text-sm font-medium font-mono text-gray-300">
              {new Date(currentTime * 1000).toISOString().substr(14, 5)} /
              {videoRef.current?.duration ? new Date(videoRef.current.duration * 1000).toISOString().substr(14, 5) : "00:00"}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 px-3 py-1 bg-gray-800/80 backdrop-blur rounded-full border border-gray-700/50 shadow-sm">
              <div className={`w-2 h-2 rounded-full ${workerStatus === WorkerStatus.COMPLETED ? 'bg-green-500 shadow-[0_0_5px_rgba(34,197,94,0.5)]' :
                workerStatus === WorkerStatus.ERROR ? 'bg-red-500' :
                  workerStatus === WorkerStatus.IDLE ? 'bg-gray-500' : 'bg-indigo-500 animate-pulse'
                }`} />
              <span className="text-xs text-gray-300 uppercase font-bold tracking-wider">
                {workerStatus === WorkerStatus.COMPLETED ? (useCloudAI ? 'Cloud Ready' : 'Local Ready') :
                  workerStatus === WorkerStatus.TRANSCRIBING ? 'Processing...' :
                    workerStatus === WorkerStatus.ERROR ? 'Error' : 'Idle'}
              </span>
            </div>

            <div className="flex items-center gap-2 px-3 py-1 bg-gray-800/80 backdrop-blur rounded-lg border border-gray-700/50" title="Target Language">
              <Globe size={14} className="text-indigo-400" />
              <span className="text-xs font-bold text-gray-200">{nativeLang.toUpperCase()}</span>
            </div>

            <button
              onClick={() => setShowSettings(!showSettings)}
              className="text-gray-300 hover:text-white transition-colors p-2 hover:bg-gray-800 rounded-full"
            >
              <Settings size={20} />
            </button>
          </div>
        </div>
      </div>

      {/* Settings Menu Modal */}
      {showSettings && (
        <div className="absolute bottom-24 right-6 w-72 bg-gray-900/95 backdrop-blur-xl border border-gray-700 rounded-2xl shadow-2xl p-5 animate-in slide-in-from-bottom-2 z-[60]">
          <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4">Current Session</h3>

          <div className="space-y-1 mb-4">
            <div className="flex justify-between text-sm">
              <span className="text-gray-400">Mode</span>
              <span className={`font-medium ${useCloudAI ? 'text-blue-400' : 'text-indigo-400'}`}>{useCloudAI ? 'Cloud (Gemini)' : 'Local (WebGPU)'}</span>
            </div>
            {!useCloudAI && (
              <div className="flex justify-between text-sm">
                <span className="text-gray-400">Model</span>
                <span className="text-gray-200">{modelSize}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-gray-400">Learning</span>
              <span className="text-gray-200">{targetLang.toUpperCase()} → {nativeLang.toUpperCase()}</span>
            </div>
          </div>

          <div className="h-px bg-gray-800 my-4" />

          <button
            onClick={handleReconfigure}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-indigo-600 text-gray-200 hover:text-white transition-all text-sm font-medium"
          >
            <RotateCcw size={16} />
            <span>Change Configuration</span>
          </button>
        </div>
      )}

      {/* Error Toast */}
      {error && (
        <div className="absolute top-24 left-1/2 transform -translate-x-1/2 bg-red-500/90 backdrop-blur text-white px-6 py-3 rounded-full shadow-2xl flex items-center gap-3 animate-in slide-in-from-top-4 z-[70]">
          <XCircle size={20} />
          <span className="font-medium text-sm">{error}</span>
          <button onClick={() => setError(null)} className="ml-2 bg-white/20 hover:bg-white/30 rounded-full p-1 transition-colors">
            <XCircle size={14} />
          </button>
        </div>
      )}
    </div>
  );
}