export interface FlashcardQueueConfig {
  /**
   * Waiting numbers representing how many OTHER card reviews must occur
   * before this card is shown again.
   * Default: [1, 3, 10, 30, 100]
   */
  waitingIntervals?: number[];
}

export interface QueuedCard {
  cardId: string;
  reviewCount: number;
  scheduledAtPosition: number;
}

export interface FlashcardQueueState {
  queue: QueuedCard[];
  reviewCounter: number;
  waitingIntervals: number[];
}

export class FlashcardQueueManager {
  private queue: QueuedCard[] = [];
  private reviewCounter: number = 0;
  private readonly waitingIntervals: number[];
  private fifo: boolean = false; // false: lifo (last in first out).

  constructor(config?: FlashcardQueueConfig) {
    this.waitingIntervals = config?.waitingIntervals ?? [1, 3, 10, 30, 100];
  }

  /**
   * Advances the progress of the flashcard review session.
   *
   * @param reviewedCardId The ID of the card that was just completed, or `undefined` / `null` if starting a fresh session.
   * @param ignoreReviewCounter Do not increment the review counter for this call and do not check the
   *   scheduledAtPosition for the next card. Give instead any next card that is not the same as the reviewedCardId.
   * @returns The ID of the next due card from the queue, or `null` if no queued card is due (indicating a new card can be introduced).
   */
  public progress(reviewedCardId?: string | null, ignoreReviewCounter: boolean = false): string | null {
    if (!ignoreReviewCounter) {
      // Increment total review counter on every progress call
      this.reviewCounter++;

      // 1. Process the card that was just completed (if provided)
      if (reviewedCardId) {
        this.requeueCard(reviewedCardId);
      }
    }

    // 2. Check if the top card in the queue is ready for review
    const head = this.queue[0];
    if (head && head.scheduledAtPosition <= this.reviewCounter) {
      // Return the due card ID without modifying its queue state.
      // The state only updates on the NEXT progress call when this card ID is passed back.
      return head.cardId;
    }

    if (ignoreReviewCounter) {
      // Ignore scheduledAtPosition, just take anything that’s not the
      // same card we just reviewed.
      const card = this.queue.find(item => item.cardId !== reviewedCardId);
      return card?.cardId ?? null;
    }

    // No card is ready to be reviewed; caller should introduce a new card
    return null;
  }

  /**
   * Handles updating the review count and inserting/re-queuing the card.
   */
  private requeueCard(cardId: string): void {
    let reviewCount = 0;

    // Remove the card if it was previously in the queue (e.g. at the top position)
    const existingIndex = this.queue.findIndex((item) => item.cardId === cardId);
    if (existingIndex !== -1) {
      const [existingCard] = this.queue.splice(existingIndex, 1);
      reviewCount = existingCard.reviewCount;
    }

    // Increment review count for this card
    reviewCount++;

    // Determine waiting steps based on intervals (fall back to max interval if exceeded)
    const intervalIndex = Math.min(reviewCount - 1, this.waitingIntervals.length - 1);
    const waitNumber = this.waitingIntervals[intervalIndex];

    const scheduledAtPosition = this.reviewCounter + waitNumber;

    const updatedCard: QueuedCard = {
      cardId,
      reviewCount,
      scheduledAtPosition,
    };

    // Insert into queue ordered by scheduledAtPosition ascending
    this.insertInOrder(updatedCard);
  }

  /**
   * Inserts a card into the queue maintained in ascending order of `scheduledAtPosition`.
   */
  private insertInOrder(card: QueuedCard): void {
    const insertIndex = this.queue.findIndex(
      // Fifo: insert new item at the end of same-position items.
      // Lifo: insert new item at the beginning of same-position items.
      this.fifo
        ? ((item) => item.scheduledAtPosition > card.scheduledAtPosition)
        : ((item) => item.scheduledAtPosition >= card.scheduledAtPosition)
    );

    if (insertIndex === -1) {
      this.queue.push(card);
    } else {
      this.queue.splice(insertIndex, 0, card);
    }
  }

  /**
   * Helper method to inspect internal queue state.
   */
  public getState(): FlashcardQueueState {
    return {
      reviewCounter: this.reviewCounter,
      queue: [...this.queue],
      waitingIntervals: [...this.waitingIntervals],
    };
  }

  /**
   * Restores the queue manager state from a serialized state object.
   * @param state The serialized state to restore
   */
  public restoreState(state: FlashcardQueueState): void {
    this.reviewCounter = state.reviewCounter;
    this.queue = [...state.queue];
    this.waitingIntervals = [...state.waitingIntervals];
  }
}

export interface ArrayCard {
  // This is just for duck-typing, the actual array item would contain
  // more information.
  id: string;
}

export class FlashcardArrayQueueFeeder<T extends ArrayCard = ArrayCard> {
  private queueManager: FlashcardQueueManager;
  private cardsArray: T[];
  private nextArrayWordIndex: number;
  private currentCardId: string | null = null;

  constructor(
    queueManager: FlashcardQueueManager,
    cardsArray: T[],
    initialIndex: number = 0
  ) {
    this.queueManager = queueManager;
    this.cardsArray = cardsArray;
    this.nextArrayWordIndex = initialIndex;
    // If initialIndex is not 0, it means we are restoring state.
    // We need to find the currentCardId based on the initialIndex.
    if (initialIndex > 0 && initialIndex <= cardsArray.length) {
      this.currentCardId = cardsArray[initialIndex - 1].id;
    }
  }

  /**
   * Returns the index of the next card that would be fed from the array.
   * This is used for persisting/restoring progress.
   */
  public getArrayIndex(): number {
    return this.nextArrayWordIndex;
  }

  private getCardById(cardId: string): T | undefined {
    return this.cardsArray.find(card => card.id === cardId);
  }

  public progress(): T | null {
    // First, try to get a card from the queue manager.
    const queuedCardId = this.queueManager.progress(this.currentCardId);

    let nextCard: T | null = null;
    let nextCardId: string | null = null;

    if (queuedCardId) {
      // A card is due from the queue.
      nextCard = this.getCardById(queuedCardId) ?? null;
      nextCardId = queuedCardId;
    } else {
      // No card is due from the queue, so try to get a new card from the array.
      if (this.nextArrayWordIndex < this.cardsArray.length) {
        const newCard = this.cardsArray[this.nextArrayWordIndex];
        nextCard = newCard;
        nextCardId = newCard.id;
        this.nextArrayWordIndex++;
      } else {
        // The array is exhausted. If there's only one card, it might be the same as currentCardId.
        // In this case, we need to force progress the queue again to see if any card is due.
        if (this.cardsArray.length === 1 && this.currentCardId === this.cardsArray[0].id) {
          nextCardId = this.queueManager.progress(this.currentCardId, true); // Ignore review counter, just get next due
          nextCard = this.getCardById(nextCardId ?? '') ?? null;
        } else {
          // Array exhausted and no card due from queue.
          nextCardId = null;
          nextCard = null;
        }
      }
    }

    // Update the current card ID for the next iteration.
    this.currentCardId = nextCardId;

    return nextCard;
  }
}
