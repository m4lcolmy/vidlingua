
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { SubtitleSegment } from '../types';

interface SubtitleOverlayProps {
  currentTime: number;
  subtitles: SubtitleSegment[];
  isRTL: boolean;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  onTranslateWord: (word: string) => Promise<string>;
  onPrefetch: (words: string[]) => void;
}

export const SubtitleOverlay: React.FC<SubtitleOverlayProps> = ({
  currentTime,
  subtitles,
  isRTL,
  onHoverStart,
  onHoverEnd,
  onTranslateWord,
  onPrefetch
}) => {
  const [hoveredWord, setHoveredWord] = useState<{ word: string, x: number, y: number } | null>(null);
  const [translation, setTranslation] = useState<string>('');
  const [isTranslating, setIsTranslating] = useState(false);

  // Ref for debounce timer to prevent stuttering when moving between words
  const resumeTimeoutRef = useRef<number | null>(null);

  // Find current segment
  const currentSegment = useMemo(() => {
    return subtitles.find(s => currentTime >= s.start && currentTime <= s.end);
  }, [currentTime, subtitles]);

  // Split text into words for interaction
  // We split by space but keep punctuation attached visually
  const words = useMemo(() => {
    if (!currentSegment) return [];
    return currentSegment.text.trim().split(/\s+/);
  }, [currentSegment]);

  // Prefetch Effect
  useEffect(() => {
    if (words.length > 0) {
      // Clean words for API (remove punctuation)
      const cleanWords = words.map(w => w.replace(/[.,/#!$%^&*;:{}=\-_`~()؟،]/g, ""));
      // Fire and forget prefetch
      onPrefetch(cleanWords);
    }
  }, [words, onPrefetch]);

  const handleMouseEnter = (e: React.MouseEvent, rawWord: string) => {
    // Clear any pending resume action
    if (resumeTimeoutRef.current) {
      clearTimeout(resumeTimeoutRef.current);
      resumeTimeoutRef.current = null;
    }

    // Pause immediately
    onHoverStart();

    const rect = (e.target as HTMLElement).getBoundingClientRect();

    // Clean the word for translation (remove punctuation)
    const cleanWord = rawWord.replace(/[.,/#!$%^&*;:{}=\-_`~()؟،]/g, "");

    setHoveredWord({
      word: cleanWord,
      x: rect.left + (rect.width / 2),
      y: rect.top
    });
  };

  const handleMouseLeave = () => {
    // Don't resume immediately. User might be moving to the next word.
    // Wait 150ms.
    resumeTimeoutRef.current = window.setTimeout(() => {
      setHoveredWord(null);
      setTranslation('');
      setIsTranslating(false);
      onHoverEnd(); // Resume video
    }, 300);
  };

  // Handle Translation Effect
  useEffect(() => {
    let isMounted = true;

    if (hoveredWord) {
      setIsTranslating(true);
      setTranslation('');

      if (!hoveredWord.word.trim()) {
        setTranslation('...');
        setIsTranslating(false);
        return;
      }

      onTranslateWord(hoveredWord.word)
        .then((result) => {
          if (isMounted) {
            setTranslation(result);
            setIsTranslating(false);
          }
        })
        .catch(() => {
          if (isMounted) {
            setTranslation("Error");
            setIsTranslating(false);
          }
        });
    }

    return () => { isMounted = false; };
  }, [hoveredWord, onTranslateWord]);

  if (!currentSegment) return null;

  return (
    <div className="absolute bottom-32 left-0 right-0 px-8 py-4 text-center pointer-events-none flex justify-center z-50">
      <div
        className={`
          inline-block bg-black/70 backdrop-blur-md px-6 py-4 rounded-xl 
          text-2xl font-medium text-white shadow-2xl pointer-events-auto transition-all leading-relaxed
          ${isRTL ? 'rtl' : 'ltr'}
        `}
        dir={isRTL ? 'rtl' : 'ltr'}
      >
        {words.map((word, index) => (
          <span
            key={index}
            className="inline-block px-1 rounded-md cursor-pointer hover:bg-indigo-500/30 hover:text-indigo-200 transition-colors duration-75 select-none"
            onMouseEnter={(e) => handleMouseEnter(e, word)}
            onMouseLeave={handleMouseLeave}
          >
            {word}
          </span>
        ))}
      </div>

      {/* Tooltip Popup */}
      {hoveredWord && (
        <div
          className="fixed z-[60] bg-white text-gray-900 text-sm font-bold px-4 py-3 rounded-lg shadow-2xl transform -translate-x-1/2 -translate-y-full pointer-events-none transition-opacity duration-200 border border-gray-200"
          style={{
            left: hoveredWord.x,
            top: hoveredWord.y - 12,
            minWidth: '120px',
            textAlign: 'center'
          }}
        >
          <div className="text-[10px] text-gray-400 uppercase mb-1 tracking-widest font-bold">Translation</div>

          <div className="text-indigo-700 text-lg min-h-[1.5rem] flex items-center justify-center">
            {isTranslating ? (
              <svg className="animate-spin h-5 w-5 text-indigo-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            ) : (
              <span className="capitalize">{translation}</span>
            )}
          </div>

          {/* Tooltip Arrow */}
          <div className="absolute bottom-0 left-1/2 transform -translate-x-1/2 translate-y-1.5 w-3 h-3 bg-white rotate-45 border-r border-b border-gray-200"></div>
        </div>
      )}
    </div>
  );
};