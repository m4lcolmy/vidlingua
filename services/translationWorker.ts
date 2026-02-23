
export function createTranslationWorker(): Worker {
    const workerCode = `
    import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2';

    env.allowLocalModels = false;
    env.useBrowserCache = true;

    let translator = null;
    let currentSrc = '';
    let currentTgt = '';

    // FLORES-200 Code Mapping
    const LANG_MAP = {
      'ar': 'arb_Arab',
      'en': 'eng_Latn',
      'es': 'spa_Latn',
      'fr': 'fra_Latn',
      'ja': 'jpn_Jpan',
      'zh': 'zho_Hans',
      'de': 'deu_Latn',
      'it': 'ita_Latn',
      'pt': 'por_Latn',
      'ru': 'rus_Cyrl',
    };

    self.addEventListener('message', async (e) => {
      const { type, data } = e.data;

      if (type === 'INIT') {
        try {
            self.postMessage({ type: 'STATUS', payload: 'LOADING' });
            
            // Use NLLB-200 Distilled (600M) - Quantized
            // This is a good balance for browser usage (~300MB compressed)
            translator = await pipeline('translation', 'Xenova/nllb-200-distilled-600M', {
                device: 'webgpu',
                progress_callback: (progress) => {
                    if (progress.status === 'progress') {
                        self.postMessage({ 
                            type: 'PROGRESS', 
                            payload: { percent: progress.progress, file: progress.file } 
                        });
                    }
                }
            });

            self.postMessage({ type: 'STATUS', payload: 'READY' });
        } catch (err) {
            self.postMessage({ type: 'ERROR', payload: err.message });
        }
      }

      if (type === 'TRANSLATE') {
        if (!translator) {
            self.postMessage({ type: 'ERROR', payload: 'Translator not initialized' });
            return;
        }

        const { text, srcLang, tgtLang } = data;
        const srcCode = LANG_MAP[srcLang] || 'eng_Latn';
        const tgtCode = LANG_MAP[tgtLang] || 'eng_Latn';

        try {
            const output = await translator(text, {
                src_lang: srcCode,
                tgt_lang: tgtCode,
            });

            // NLLB returns an array of objects with 'translation_text'
            const result = output[0]?.translation_text;
            self.postMessage({ type: 'RESULT', payload: { original: text, translation: result } });

        } catch (err) {
            self.postMessage({ type: 'ERROR', payload: err.message });
        }
      }
    });
  `;

    const blob = new Blob([workerCode], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    return new Worker(url, { type: 'module' });
}
