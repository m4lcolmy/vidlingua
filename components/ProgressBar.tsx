import React from 'react';
import { WorkerStatus } from '../types';
import { XCircle, Loader2, FileAudio } from 'lucide-react';

interface ProgressBarProps {
  status: WorkerStatus;
  progress: number; // 0 to 100
  onCancel: () => void;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({ status, progress, onCancel }) => {
  if (status === WorkerStatus.IDLE || status === WorkerStatus.COMPLETED || status === WorkerStatus.ERROR || status === WorkerStatus.CANCELLED) {
    return null;
  }

  let message = '';
  let Icon = Loader2;

  switch (status) {
    case WorkerStatus.LOADING_MODEL:
      message = 'Downloading AI Model (First run only)...';
      break;
    case WorkerStatus.DECODING:
      message = 'Extracting Audio from Video...';
      Icon = FileAudio;
      break;
    case WorkerStatus.TRANSCRIBING:
      message = 'Transcribing Audio (WebGPU)...';
      break;
  }

  // For decoding, we might not have exact progress, so we show indeterminate or static
  const showProgress = status !== WorkerStatus.DECODING;

  return (
    <div className="absolute top-4 left-1/2 transform -translate-x-1/2 z-40 w-full max-w-md animate-in fade-in slide-in-from-top-4">
      <div className="bg-gray-900/90 backdrop-blur-md border border-gray-700 rounded-full p-2 pl-4 pr-2 flex items-center shadow-2xl gap-4">
        
        <div className="flex items-center gap-3 flex-1">
          <Icon className={`w-4 h-4 text-indigo-400 ${status === WorkerStatus.DECODING ? 'animate-pulse' : 'animate-spin'}`} />
          <div className="flex-1">
            <div className="flex justify-between text-xs font-medium text-gray-300 mb-1">
              <span>{message}</span>
              {showProgress && <span>{Math.round(progress)}%</span>}
            </div>
            <div className="h-1.5 bg-gray-700 rounded-full overflow-hidden">
              <div 
                className={`h-full bg-indigo-500 transition-all duration-300 ease-out ${status === WorkerStatus.DECODING ? 'animate-pulse w-full' : ''}`}
                style={showProgress ? { width: `${progress}%` } : {}}
              />
            </div>
          </div>
        </div>

        <button 
          onClick={onCancel}
          className="p-1.5 hover:bg-gray-700 rounded-full text-gray-400 hover:text-red-400 transition-colors"
          title="Cancel Processing"
        >
          <XCircle size={20} />
        </button>

      </div>
    </div>
  );
};