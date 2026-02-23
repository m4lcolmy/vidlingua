export interface SubtitleSegment {
  id: number;
  start: number; // seconds
  end: number; // seconds
  text: string;
  words?: { word: string; start: number; end: number }[]; // Optional precise timing
}

export enum AppState {
  SETUP = 'SETUP',
  PLAYING = 'PLAYING',
}

export enum WorkerStatus {
  IDLE = 'IDLE',
  LOADING_MODEL = 'LOADING_MODEL',
  DECODING = 'DECODING',
  TRANSCRIBING = 'TRANSCRIBING',
  COMPLETED = 'COMPLETED',
  ERROR = 'ERROR',
  CANCELLED = 'CANCELLED'
}

export interface WorkerMessage {
  type: 'STATUS' | 'PROGRESS' | 'RESULT' | 'ERROR';
  payload?: any;
}

export interface TranscriptionConfig {
  language: string; // e.g., 'ar'
  modelSize: 'tiny' | 'base' | 'small'; 
}