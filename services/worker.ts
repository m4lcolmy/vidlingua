
// We wrap the worker code in a function to create a Blob URL.
// This avoids "Invalid URL" errors with relative paths in some environments
// and ensures the worker is self-contained.

export function createWorker(): Worker {
  const workerCode = `
    import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2';

    // Skip local model checks for browser environment
    env.allowLocalModels = false;
    env.useBrowserCache = true;

    let transcriber = null;

    // Helper to map raw output
    const formatResult = (output) => {
      if (!output || !output.chunks) return [];
      
      return output.chunks.map((chunk, index) => {
        let start = chunk.timestamp[0];
        let end = chunk.timestamp[1];
        
        // Heuristic: If end is missing, estimate based on text length.
        // Average speaking rate is roughly 15-20 chars/sec.
        // We use 0.06s per char + 0.2s buffer, clamped to min 1s.
        if (end === null || end === undefined) {
            const duration = Math.max(0.8, (chunk.text.length * 0.06) + 0.2); 
            end = start + duration;
        }

        return {
          id: index,
          start: start,
          end: end,
          text: chunk.text.trim(),
          words: [] 
        };
      });
    };

    self.addEventListener('message', async (e) => {
      const { type, data } = e.data;

      if (type === 'ABORT') {
        // Transformers.js pipeline doesn't support immediate aborting of the
        // underlying ONNX runtime easily, but we can mark status.
        self.postMessage({ type: 'STATUS', payload: 'CANCELLED' });
        return;
      }

      if (type === 'START') {
        const { audio, config } = data; // audio is now Float32Array
        const { language, modelSize } = config;

        try {
          self.postMessage({ type: 'STATUS', payload: 'LOADING_MODEL' });
          
          // 1. Initialize Pipeline (Singleton pattern per model size)
          if (!transcriber) {
            const modelName = 'Xenova/whisper-' + modelSize;
            transcriber = await pipeline('automatic-speech-recognition', modelName, {
                device: 'webgpu',
                progress_callback: (progress) => {
                    if (progress.status === 'progress') {
                        self.postMessage({ 
                            type: 'PROGRESS', 
                            payload: { stage: 'download', percent: progress.progress } 
                        });
                    }
                }
            });
          }

          self.postMessage({ type: 'STATUS', payload: 'TRANSCRIBING' });

          // 2. Run Inference
          // We pass the Float32Array directly. 
          // chunk_length_s handles the "chunking" to prevent VRAM/Memory OOM during inference.
          const output = await transcriber(audio, {
            language: language,
            task: 'transcribe',
            chunk_length_s: 30,
            stride_length_s: 5,
            return_timestamps: true,
          });

          const formatted = formatResult(output);
          
          self.postMessage({ type: 'RESULT', payload: formatted });
          self.postMessage({ type: 'STATUS', payload: 'COMPLETED' });

        } catch (error) {
          console.error('Worker Error:', error);
          self.postMessage({ 
              type: 'ERROR', 
              payload: error.message || "Unknown error in transcription worker" 
          });
        }
      }
    });
  `;

  const blob = new Blob([workerCode], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  return new Worker(url, { type: 'module' });
}