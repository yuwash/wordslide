// Import statements remain unchanged
import defaultMapping from './tokipona-12-emoji.json';
import { FlashcardQueueManager, FlashcardArrayQueueFeeder } from './queue';
import type { ArrayCard } from './queue';

export interface WordItem extends ArrayCard { // Ensure WordItem extends ArrayCard for type compatibility
  id: string;
  word: string;
  meaning: string;
}

export interface MnemonicLetterMapping {
  emoji?: string;
  file?: string;
  description: string;
}

export interface MnemonicMapping {
  alphabet: string;
  mappings: Record<string, MnemonicLetterMapping>;
}

export interface AppStateSnapshot {
  words: WordItem[];
  duration: number;
  mnemonicMapping: MnemonicMapping;
  mnemonicMappingName: string;
  queueState: ReturnType<FlashcardQueueManager['getState']>;
  currentWordIndex: number;
  emojiFontSize: number;
}

const defaultWords: WordItem[] = [
  { id: '1', word: 'králik', meaning: 'rabbit' },
  { id: '2', word: 'ovca', meaning: 'sheep' },
  { id: '3', word: 'okno', meaning: 'window' },
  { id: '4', word: 'stôl', meaning: 'table' },
  { id: '5', word: 'včela', meaning: 'bee' }
];

class AppState {
  words = $state<WordItem[]>(defaultWords);
  duration = $state<number>(2); // in seconds
  mnemonicMapping = $state<MnemonicMapping>(defaultMapping as MnemonicMapping);
  mnemonicMappingName = $state<string>('tokipona-12-emoji.json');
  queueManager = $state<FlashcardQueueManager>(new FlashcardQueueManager());
  queueFeeder: FlashcardArrayQueueFeeder<WordItem> | null = null; // Initialize as null
  currentWordIndex = $state<number>(0);
  emojiFontSize = $state<number>(5);

  constructor() {
    this.loadFromLocalStorage();
    // Ensure queueFeeder is initialized after loading state
    this.recreateQueueFeeder();
  }

  private recreateQueueFeeder() {
    this.queueFeeder = new FlashcardArrayQueueFeeder<WordItem>(
      this.queueManager,
      this.words,
      this.currentWordIndex // Pass the currentWordIndex to initialize the feeder
    );
  }

  private loadFromLocalStorage(): void {
    try {
      // Load words
      const savedWords = localStorage.getItem('wordslide_words');
      if (savedWords) {
        this.words = JSON.parse(savedWords);
      }

      // Load duration
      const savedDuration = localStorage.getItem('wordslide_duration');
      if (savedDuration) {
        this.duration = parseInt(savedDuration, 10);
      }

      // Load mnemonic mapping
      const savedMnemonicMapping = localStorage.getItem('wordslide_mnemonicMapping');
      if (savedMnemonicMapping) {
        this.mnemonicMapping = JSON.parse(savedMnemonicMapping);
      }

      // Load mnemonic mapping name
      const savedMnemonicMappingName = localStorage.getItem('wordslide_mnemonicMappingName');
      if (savedMnemonicMappingName) {
        this.mnemonicMappingName = savedMnemonicMappingName;
      }

      // Load queue state
      const savedQueueState = localStorage.getItem('wordslide_queueState');
      if (savedQueueState) {
        const parsedQueueState = JSON.parse(savedQueueState);
        this.queueManager.restoreState(parsedQueueState);
      }

      // Load current word index
      const savedCurrentWordIndex = localStorage.getItem('wordslide_currentWordIndex');
      if (savedCurrentWordIndex) {
        this.currentWordIndex = parseInt(savedCurrentWordIndex, 10);
      }

      // Load emoji font size
      const savedEmojiFontSize = localStorage.getItem('wordslide_emojiFontSize');
      if (savedEmojiFontSize) {
        const parsed = parseInt(savedEmojiFontSize, 10);
        if (!isNaN(parsed)) {
          this.emojiFontSize = Math.min(25, Math.max(5, parsed));
        }
      }

    } catch (error) {
      console.error('Failed to load state from localStorage:', error);
    }
  }

  private saveItemToLocalStorage(key: string, value: string): void {
    const absoluteKey = 'wordslide_' + key;
    try {
      localStorage.setItem(absoluteKey, value);
    } catch (error) {
      console.error('Failed to save state to localStorage:', error);
    }
  }

  setWords(newWords: WordItem[]) {
    this.words = newWords;
    this.recreateQueueFeeder(); // Recreate feeder with new words and reset index
    this.saveItemToLocalStorage('words', JSON.stringify(this.words));
    // Reset currentWordIndex and queue state when words change
    this.setCurrentWordIndex(0);
    this.queueManager.restoreState({ queue: [], reviewCounter: 0, waitingIntervals: this.queueManager.getState().waitingIntervals });
    this.saveQueueState();
  }

  setDuration(secs: number) {
    this.duration = secs;
    this.saveItemToLocalStorage('duration', this.duration.toString());
  }

  setMnemonicMapping(mapping: MnemonicMapping, name: string = 'custom mapping') {
    this.mnemonicMapping = mapping;
    this.mnemonicMappingName = name;
    this.saveItemToLocalStorage('mnemonicMapping', JSON.stringify(this.mnemonicMapping));
    this.saveItemToLocalStorage('mnemonicMappingName', this.mnemonicMappingName);
  }

  setCurrentWordIndex(index: number) {
    this.currentWordIndex = index;
    // Update the feeder's internal index and current card ID
    if (this.queueFeeder) {
      // Re-initialize feeder with the new index. This will also update its internal currentCardId.
      this.queueFeeder = new FlashcardArrayQueueFeeder<WordItem>(
        this.queueManager,
        this.words,
        this.currentWordIndex
      );
    }
    this.saveItemToLocalStorage('currentWordIndex', this.currentWordIndex.toString());
  }

  setEmojiFontSize(size: number) {
    this.emojiFontSize = Math.min(25, Math.max(5, size));
    this.saveItemToLocalStorage('emojiFontSize', this.emojiFontSize.toString());
  }

  saveQueueState() {
    this.saveItemToLocalStorage('queueState', JSON.stringify(this.queueManager.getState()));
  }

  /**
   * Get the current state of the application as a serializable object
   */
  getState(): AppStateSnapshot {
    return {
      words: [...this.words],
      duration: this.duration,
      mnemonicMapping: {...this.mnemonicMapping},
      mnemonicMappingName: this.mnemonicMappingName,
      queueState: this.queueManager.getState(),
      currentWordIndex: this.currentWordIndex,
      emojiFontSize: this.emojiFontSize
    };
  }

  /**
   * Restore the application state from a previously saved snapshot
   */
  restoreState(state: AppStateSnapshot): void {
    this.words = [...state.words];
    this.duration = state.duration;
    this.mnemonicMapping = {...state.mnemonicMapping};
    this.mnemonicMappingName = state.mnemonicMappingName;
    this.queueManager.restoreState(state.queueState);
    this.currentWordIndex = state.currentWordIndex;
    this.emojiFontSize = state.emojiFontSize ?? 5;
    // Ensure queueFeeder is recreated with the restored state
    this.recreateQueueFeeder();
  }
}

export const appState = new AppState();

/**
 * Advances the feeder created by {@link createAppStateFeeder} and persists the
 * resulting AppState (queue state and current word index) to localStorage.
 *
 * @returns The next {@link WordItem} to review, or `null` when the word list is exhausted.
 */
export function progressAppStateFeeder(): WordItem | null {
  if (!appState.queueFeeder) {
    console.error("queueFeeder is not initialized!");
    return null;
  }

  // The progress method of queueFeeder now handles getting the next card
  // from either the queue or the array, and updates its internal state.
  const nextCard = appState.queueFeeder.progress();

  if (nextCard) {
    // Find the index of the nextCard in the appState.words array.
    // This is crucial for updating currentWordIndex correctly.
    const nextIndex = appState.words.findIndex(word => word.id === nextCard.id);
    if (nextIndex !== -1) {
      appState.setCurrentWordIndex(nextIndex);
    } else {
      // This case should ideally not happen if nextCard is from appState.words
      console.error(`Card with ID ${nextCard.id} not found in appState.words`);
      // Fallback: if the card is not found, we might need to reset or handle error.
      // For now, we'll just not update currentWordIndex if it's not found.
    }
  } else {
    // No more cards to show, either from queue or array.
    // We might want to reset the currentWordIndex or indicate completion.
    // For now, let's set it to the end of the array if it's not already.
    if (appState.currentWordIndex < appState.words.length) {
      appState.setCurrentWordIndex(appState.words.length);
    }
  }

  appState.saveQueueState(); // Save the state of the queue manager
  return nextCard;
}
