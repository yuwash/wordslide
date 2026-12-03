<script lang="ts">
  import { onDestroy } from 'svelte';
  import { appState } from '../lib/state.svelte';
  import { splitWordIntoGroups, getRepresentativeGrapheme, mapToTokiPona } from '../lib/tokipona-12-sk';

  let step = $state(0);
  let isPlaying = $state(false);
  let intervalId: any = null;
  let learnContainer: HTMLDivElement | null = $state(null);
  let isFullscreen = $state(false);
  let isMoreOpen = $state(false);

  // Derive active word
  const activeWord = $derived(appState.words[appState.currentWordIndex] || null);

  // Derive groups of the active word
  const groups = $derived(activeWord ? splitWordIntoGroups(activeWord.word) : []);
  const G = $derived(groups.length);
  const M = $derived(Math.min(G, 3));

  // A group that consists of just its representative letter needs no separate text phase
  function isSingleLetterGroup(group: string): boolean {
    return group === getRepresentativeGrapheme(group);
  }

  // Reveal phases for the first M groups: every group gets an emoji phase, and a
  // text phase only when it adds letters beyond the ruby letter shown with the emoji.
  const revealPhases = $derived(() => {
    const list: { gIdx: number; phase: 0 | 1 }[] = [];
    for (let i = 0; i < M; i++) {
      list.push({ gIdx: i, phase: 0 });
      if (!isSingleLetterGroup(groups[i])) {
        list.push({ gIdx: i, phase: 1 });
      }
    }
    return list;
  });

  const totalSteps = $derived(revealPhases().length + (G > 3 ? 1 : 0));

  // Derive displayed text for the current step
  const stepTextState = $derived(() => {
    if (!activeWord || G === 0) {
      return { text: '...', isFullyRevealed: false };
    }

    if (step === 0) {
      return { text: '...', isFullyRevealed: false };
    }

    // Check if it's the "all remaining" step for G > 3
    if (G > 3 && step === totalSteps) {
      return { text: activeWord.word, isFullyRevealed: true };
    }

    // It's one of the first M groups
    const current = revealPhases()[step - 1];
    if (!current) {
      return { text: '...', isFullyRevealed: false };
    }

    const { gIdx, phase } = current;
    const isLastGroup = gIdx === G - 1;

    if (phase === 0) {
      // Emoji phase: reveal the ruby letter together with its emoji
      const shownText = groups.slice(0, gIdx).join('') + getRepresentativeGrapheme(groups[gIdx]);
      // If this is the last group and its text phase is skipped, the word is complete
      const isFullyRevealed = isLastGroup && isSingleLetterGroup(groups[gIdx]);
      return {
        text: shownText + (isFullyRevealed ? '' : '...'),
        isFullyRevealed
      };
    } else {
      // Text phase: show groups up to gIdx
      const shownText = groups.slice(0, gIdx + 1).join('');
      const isFullyRevealed = isLastGroup;
      return {
        text: shownText + (isFullyRevealed ? '' : '...'),
        isFullyRevealed
      };
    }
  });

  const currentText = $derived(stepTextState().text);
  const isFullyRevealed = $derived(stepTextState().isFullyRevealed);

  // Derive visible emojis with ruby pronunciation guides for the current step
  const visibleEmojis = $derived(() => {
    if (!activeWord || G === 0 || step === 0) {
      return [];
    }

    let count = 0;
    if (G > 3 && step === totalSteps) {
      count = M;
    } else {
      const current = revealPhases()[step - 1];
      if (!current) return [];
      count = current.gIdx + 1;
    }

    const list: { emoji?: string; file?: string; rep: string }[] = [];
    for (let i = 0; i < count; i++) {
      const repGrapheme = getRepresentativeGrapheme(groups[i]);
      const tpLetter = mapToTokiPona(repGrapheme);
      const entry = appState.mnemonicMapping.mappings[tpLetter];
      
      if (entry) {
        if (entry.emoji) {
          list.push({
            emoji: entry.emoji,
            rep: repGrapheme.toLowerCase()
          });
        } else if (entry.file) {
          list.push({
            file: entry.file,
            rep: repGrapheme.toLowerCase()
          });
        }
      }
    }
    return list;
  });

  // The tokipona letter of the next emoji that will be revealed (null if none)
  const nextEmojiLetter = $derived(() => {
    if (!activeWord || G === 0) return null;
    const phases = revealPhases();
    for (let i = step; i < phases.length; i++) {
      if (phases[i].phase === 0) {
        const rep = getRepresentativeGrapheme(groups[phases[i].gIdx]);
        return mapToTokiPona(rep);
      }
    }
    return null;
  });

  // Clicking the sidebar button matching the next emoji skips ahead to that
  // emoji's reveal phase (skipping any text phase in between).
  function handleEmojiClick(letter: string) {
    if (!activeWord || G === 0) return;
    const phases = revealPhases();
    for (let i = step; i < phases.length; i++) {
      if (phases[i].phase === 0) {
        const rep = getRepresentativeGrapheme(groups[phases[i].gIdx]);
        if (mapToTokiPona(rep) === letter) {
          step = i + 1;
        }
        return;
      }
    }
  }

  function advanceStep() {
    if (appState.words.length === 0) return;
    
    // If we've fully revealed the current word, queue it for review
    if (isFullyRevealed) {
      const nextCardId = appState.queueManager.progress(activeWord.id);
      appState.saveQueueState();
      
      if (nextCardId === null) {
        // No card is due, show a new card
        nextWord();
      } else {
        // Show the due card
        const newIndex = appState.words.findIndex(w => w.id === nextCardId);
        if (newIndex !== -1) {
          step = 0;
          appState.setCurrentWordIndex(newIndex);
        } else {
          // Fallback to next card if not found
          nextWord();
        }
      }
    } else {
      // Continue revealing the current word
      if (step < totalSteps) {
        step++;
      } else {
        // Shouldn't happen with our logic, but just in case
        nextWord();
      }
    }
  }

  function previousWord() {
    if (appState.words.length === 0) return;
    step = 0;
    appState.setCurrentWordIndex(
      (appState.currentWordIndex - 1 + appState.words.length) % appState.words.length
    );
  }

  function nextWord() {
    if (appState.words.length === 0) return;
    let nextWordIndex = appState.currentWordIndex + 1;
    if (appState.words.length <= nextWordIndex) {
      // No more word to load, need to eagerly progress the queue.
      const nextCardId = appState.queueManager.progress(activeWord.id, true);
      if (nextCardId == null) return;  // There’s probably only one card.
      nextWordIndex = appState.words.findIndex(w => w.id === nextCardId);
    }
    step = 0;
    appState.setCurrentWordIndex(nextWordIndex);
  }

  function startSlideshow() {
    if (isPlaying) return;
    if (appState.words.length === 0) return;
    isPlaying = true;
  }

  function pauseSlideshow() {
    isPlaying = false;
  }

  function togglePlay() {
    if (isPlaying) {
      pauseSlideshow();
    } else {
      startSlideshow();
    }
  }

  async function toggleFullscreen() {
    if (!learnContainer) return;
    try {
      if (!document.fullscreenElement) {
        await learnContainer.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error('Fullscreen request failed:', err);
    }
  }

  function toggleMore(e: MouseEvent) {
    e.stopPropagation();
    isMoreOpen = !isMoreOpen;
  }

  function handleWindowClick() {
    if (isMoreOpen) {
      isMoreOpen = false;
    }
  }

  // Keep fullscreen state in sync (e.g. when the user presses Esc)
  $effect(() => {
    const handler = () => {
      isFullscreen = !!learnContainer && document.fullscreenElement === learnContainer;
    };
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  });

  // Effect to automatically run and update intervals when isPlaying or duration changes
  $effect(() => {
    if (isPlaying) {
      if (intervalId) clearInterval(intervalId);
      intervalId = setInterval(() => {
        advanceStep();
      }, appState.duration * 1000);
    } else {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  });

  onDestroy(() => {
    if (intervalId) clearInterval(intervalId);
  });

</script>

<svelte:window onclick={handleWindowClick} />

<div class="learn-container" bind:this={learnContainer}>
  {#if appState.words.length === 0}
    <div class="notification is-warning has-text-centered">
      <p class="title is-4">No words loaded</p>
      <p>Go to the <strong>create</strong> tab to upload or paste a CSV of vocabulary words!</p>
    </div>
  {:else if activeWord}
    <!-- Main Card Display -->
    <div class="card my-3 mx-auto">
      <div class="card-content has-text-centered">
        <!-- Word's Meaning (Always Visible) -->
        <div>
          <p class="heading is-size-6 text-uppercase tracking-wider">Meaning</p>
          <p class="title is-2 has-text-info">{activeWord.meaning}</p>
        </div>

        <hr style="opacity: 0.5;" />

        <!-- Representative Ruby Emoji Space -->
        <div class="emoji-container is-flex is-justify-content-center is-align-items-center">
          {#if visibleEmojis().length > 0}
            <div class="is-flex is-justify-content-center is-align-items-center gap-4">
              {#each visibleEmojis() as item, i (i)}
                {#if item.emoji}
                  <ruby class="has-text-centered animate-emoji" style="font-size: {appState.emojiFontSize}rem; line-height: 1; display: inline-flex; flex-direction: column-reverse; align-items: center;">
                    <span>{item.emoji}</span>
                    <rt class="has-text-weight-bold" style="font-size: 0.5em; line-height: 1.2; text-transform: lowercase; display: block; margin-bottom: 2px;">{item.rep}</rt>
                  </ruby>
                {:else if item.file}
                  <ruby class="has-text-centered animate-emoji" style="font-size: {appState.emojiFontSize}rem; line-height: 1; display: inline-flex; flex-direction: column-reverse; align-items: center;">
                    <img src={item.file} alt={item.rep} style="width: {appState.emojiFontSize}rem; height: auto; border-radius: 8px;" />
                    <rt class="has-text-weight-bold" style="font-size: 0.5em; line-height: 1.2; text-transform: lowercase; display: block; margin-bottom: 2px;">{item.rep}</rt>
                  </ruby>
                {/if}
              {/each}
            </div>
          {:else}
            <!-- Transparent placeholder to prevent visual jumping -->
            <ruby class="has-text-centered" style="font-size: {appState.emojiFontSize}rem; line-height: 1; display: inline-flex; flex-direction: column-reverse; opacity: 0" aria-hidden="true">
              <span>❓</span>
              <rt style="font-size: 0.5em; line-height: 1.2; display: block; margin-bottom: 2px;">?</rt>
            </ruby>
          {/if}
        </div>

        <!-- Compact emoji palette: click the next emoji to skip its reveal -->
        <div class="emoji-buttons fixed-grid has-6-cols is-flex-shrink-0 my-3">
          <div class="grid is-gap-0">
            {#each Object.entries(appState.mnemonicMapping.mappings) as [letter, entry]}
              <button
                class="button cell is-size-4 p-1"
                title={letter}
                onclick={() => handleEmojiClick(letter)}
              >
                {#if entry.emoji}
                  <span>{entry.emoji}</span>
                {:else if entry.file}
                  <img src={entry.file} alt={letter} />
                {/if}
              </button>
            {/each}
          </div>
        </div>

        <!-- Word Space -->
        <div class="word-container">
          <p class="heading is-size-6 text-uppercase tracking-wider">Answer</p>
          <p class="title is-1 has-text-primary" style="font-family: monospace, sans-serif; letter-spacing: 2px;">
            {currentText}
          </p>
          <p class="is-size-7">
            <!-- Progress Indicator -->
            <span class="tag is-info mr-1">Word {appState.currentWordIndex + 1} of {appState.words.length}</span>
            <span class="tag mr-1">Step {step} / {totalSteps}</span>
          </p>
        </div>
      </div>

      <!-- Card footer/progress bar -->
      <footer class="card-footer">
        <div class="column is-full p-3 is-flex is-justify-content-space-between is-align-items-center">
          <!-- Slideshow controls -->
          <div class="is-flex">
            <button
              id="play-pause-button"
              class="button {isPlaying ? 'is-danger' : 'is-success'}"
              onclick={togglePlay}
              disabled={appState.words.length === 0}
            >
              <span class="icon mr-1">
                {isPlaying ? '⏸' : '▶'}
              </span>
              <span>
                {isPlaying ? 'Pause' : 'Start'}
              </span>
            </button>

            <div class="buttons has-addons ml-2">
              <button
                class="button is-small"
                onclick={previousWord}
                disabled={appState.words.length === 0}
                title="Previous word"
              >
                ⏮ Prev Word
              </button>

              <button
                class="button is-small"
                onclick={advanceStep}
                disabled={appState.words.length === 0}
                title="Advance reveal / Next word"
              >
                ⏭ Next Reveal
              </button>

              <button
                class="button is-small"
                onclick={nextWord}
                disabled={appState.words.length === 0}
                title="Skip to next word"
              >
                Skip Word ⏭
              </button>
            </div>
          </div>
          <div class="is-flex is-align-items-center">
            <div>
              {#if isPlaying}
                <span class="tag is-danger animate-pulse">● Autoplay Active</span>
              {:else}
                <span class="tag">Paused</span>
              {/if}
            </div>
            <button
              class="button is-small ml-1"
              title={isFullscreen ? 'Exit full screen' : 'Full screen'}
              onclick={toggleFullscreen}
            >
              {isFullscreen ? '⤢' : '⛶'}
            </button>
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="dropdown is-up is-right {isMoreOpen ? 'is-active' : ''} ml-1"
              onclick={(e) => e.stopPropagation()}
            >
              <div class="dropdown-trigger">
                <button
                  class="button is-small"
                  title="More"
                  aria-haspopup="true"
                  aria-controls="more-menu"
                  onclick={toggleMore}
                >
                  ☰
                </button>
              </div>
              <div class="dropdown-menu" id="more-menu" role="menu">
                <div class="dropdown-content" style="min-width: 220px;">
                  <div class="dropdown-item">
                    <label class="label is-small mb-1" for="duration-slider">
                      Flip / Reveal: {appState.duration}s
                    </label>
                    <input
                      id="duration-slider"
                      type="range"
                      min="0.5"
                      max="10"
                      step="0.5"
                      value={appState.duration}
                      oninput={(e) => { appState.duration = parseFloat(e.currentTarget.value); }}
                      style="width: 100%;"
                    />
                    <div class="is-flex is-justify-content-space-between is-size-7 has-text-grey">
                      <span>0.5s</span>
                      <span>10s</span>
                    </div>
                  </div>
                  <hr class="dropdown-divider" />
                  <div class="dropdown-item">
                    <label class="label is-small mb-1" for="emoji-size-slider">
                      Emoji size: {appState.emojiFontSize}rem
                    </label>
                    <input
                      id="emoji-size-slider"
                      type="range"
                      min="5"
                      max="25"
                      step="1"
                      value={appState.emojiFontSize}
                      oninput={(e) => appState.setEmojiFontSize(parseInt(e.currentTarget.value, 10))}
                      style="width: 100%;"
                    />
                    <div class="is-flex is-justify-content-space-between is-size-7 has-text-grey">
                      <span>5rem</span>
                      <span>25rem</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  {/if}

</div>

<style>
  .gap-4 {
    gap: 1.5rem;
  }
  .animate-pulse {
    animation: pulse 1.5s infinite;
  }
  @keyframes pulse {
    0% { opacity: 0.6; }
    50% { opacity: 1; }
    100% { opacity: 0.6; }
  }
  .animate-emoji {
    animation: popIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
  }
  @keyframes popIn {
    0% { transform: scale(0.5); opacity: 0; }
    100% { transform: scale(1); opacity: 1; }
  }

  /* Compact emoji palette shown to the right of the reveal area */
  .emoji-buttons img {
    min-width: 1.5em;  /* For some reason it is otherwise squashed */
    height: 1.5em;
    object-fit: contain;
  }

  /* Fullscreen: show only the learn container, expanded to fill the screen */
  .learn-container:fullscreen {
    display: flex;
    flex-direction: column;
    justify-content: center;
    overflow-y: auto;
  }
  .learn-container:fullscreen .card {
    width: 100%;
  }
</style>
