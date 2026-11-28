<script lang="ts">
  import { unzipSync } from 'fflate';
  import { appState, type WordItem, type MnemonicMapping } from '../lib/state.svelte';
  import { ALPHABET_CODE } from '../lib/tokipona-12-sk';
  import defaultMapping from '../lib/tokipona-12-emoji.json';

  let pasteText = $state('');
  let fileInput: HTMLInputElement | null = $state(null);
  let zipInput: HTMLInputElement | null = $state(null);
  let uploadError = $state('');
  let successMessage = $state('');
  let showGallery = $state(false);

  const defaultMappingName = 'tokipona-12-emoji.json';

  // Store image blobs for display
  let imageBlobs: Map<string, string> = new Map();

  function cleanCSVCell(cell: string): string {
    let cleaned = cell.trim();
    if (
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
  }

  function parseCSV(text: string): WordItem[] {
    const lines = text.split(/\r?\n/);
    const parsed: WordItem[] = [];
    let hasHeader = false;

    // Determine if there is a header
    if (lines.length > 0) {
      const firstLine = lines[0].split(',');
      const col1 = cleanCSVCell(firstLine[0] || '').toLowerCase();
      const col2 = cleanCSVCell(firstLine[1] || '').toLowerCase();
      if (
        firstLine.length >= 2 &&
        (col1 === 'word' || col1 === 'words') &&
        (col2 === 'meaning' || col2 === 'meanings' || col2 === 'translation')
      ) {
        hasHeader = true;
      }
    }

    const startIdx = hasHeader ? 1 : 0;
    for (let i = startIdx; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      // Handle simple comma separation
      const cols = line.split(',');
      if (cols.length >= 2) {
        const word = cleanCSVCell(cols[0]);
        const meaning = cleanCSVCell(cols.slice(1).join(','));
        if (word && meaning) {
          parsed.push({
            id: crypto.randomUUID(),
            word,
            meaning
          });
        }
      }
    }
    return parsed;
  }

  function handlePasteUpload() {
    uploadError = '';
    successMessage = '';
    try {
      const items = parseCSV(pasteText);
      if (items.length === 0) {
        uploadError = 'No valid rows found. Format should be: word,meaning';
        return;
      }
      appState.setWords(items);
      successMessage = `Successfully loaded ${items.length} words from typed/pasted CSV.`;
      pasteText = '';
    } catch (err: any) {
      uploadError = `Error parsing CSV: ${err?.message || err}`;
    }
  }

  function handleFileUpload(event: Event) {
    uploadError = '';
    successMessage = '';
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const items = parseCSV(text);
        if (items.length === 0) {
          uploadError = 'No valid rows found in the uploaded file. Format should be: word,meaning';
          return;
        }
        appState.setWords(items);
        successMessage = `Successfully loaded ${items.length} words from ${file.name}.`;
        if (fileInput) fileInput.value = ''; // Reset file input
      } catch (err: any) {
        uploadError = `Error reading file: ${err?.message || err}`;
      }
    };
    reader.onerror = () => {
      uploadError = 'Error reading the file.';
    };
    reader.readAsText(file);
  }

  function handleZipUpload(event: Event) {
    uploadError = '';
    successMessage = '';
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const arrayBuffer = e.target?.result as ArrayBuffer;
        const uint8 = new Uint8Array(arrayBuffer);
        const unzipped = unzipSync(uint8);

        // Look for mapping.json anywhere in the zip
        const mappingKey = Object.keys(unzipped).find((key) => key.endsWith('mapping.json'));
        if (!mappingKey) {
          uploadError = "Zip file does not contain 'mapping.json'.";
          return;
        }

        const decoder = new TextDecoder();
        const jsonText = decoder.decode(unzipped[mappingKey]);
        const parsed = JSON.parse(jsonText) as MnemonicMapping;

        // Validation
        if (!parsed.alphabet) {
          uploadError = "The mapping.json file is missing the 'alphabet' field.";
          return;
        }

        if (parsed.alphabet !== ALPHABET_CODE) {
          uploadError = `Alphabet code mismatch! Expected '${ALPHABET_CODE}', but zip contains mapping for '${parsed.alphabet}'.`;
          return;
        }

        if (!parsed.mappings || typeof parsed.mappings !== 'object') {
          uploadError = "The mapping.json is missing a valid 'mappings' object.";
          return;
        }

        // Validate that all mappings have either emoji or file
        for (const [key, value] of Object.entries(parsed.mappings)) {
          if (!value.emoji && !value.file) {
            uploadError = `Mapping for '${key}' must have either 'emoji' or 'file' property.`;
            return;
          }
        }

        // Extract image files and create blob URLs
        const imageFiles = Object.keys(unzipped).filter(key => 
          key.match(/\.(jpg|jpeg|png)$/i)
        );

        // Clear existing blobs
        imageBlobs.clear();

        // Process image files
        for (const key of imageFiles) {
          const imageData = unzipped[key];
          if (imageData) {
            const blob = new Blob([imageData], { type: getImageMimeType(key) });
            const blobUrl = URL.createObjectURL(blob);
            imageBlobs.set(key, blobUrl);
          }
        }

        // Update the mapping with file paths
        const updatedMappings = { ...parsed.mappings };
        for (const [key, value] of Object.entries(updatedMappings)) {
          if (value.file) {
            // Replace file reference with blob URL if it exists
            const blobUrl = imageBlobs.get(value.file);
            if (blobUrl) {
              updatedMappings[key] = {
                ...value,
                file: blobUrl
              };
            }
          }
        }

        // Create updated mapping with resolved file paths
        const updatedMapping = {
          ...parsed,
          mappings: updatedMappings
        };

        // Use the filename as the mapping name
        appState.setMnemonicMapping(updatedMapping, file.name);
        successMessage = `Successfully loaded mnemonic mapping zip with covered alphabet '${parsed.alphabet}'.`;
        if (zipInput) zipInput.value = ''; // Reset file input
      } catch (err: any) {
        uploadError = `Error unzipping / parsing mapping: ${err?.message || err}`;
      }
    };
    reader.onerror = () => {
      uploadError = 'Error reading the zip file.';
    };
    reader.readAsArrayBuffer(file);
  }

  function getImageMimeType(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'png':
        return 'image/png';
      default:
        return 'image/png';
    }
  }

  function handleReset() {
    appState.setWords([
      { id: '1', word: 'králik', meaning: 'rabbit' },
      { id: '2', word: 'ovca', meaning: 'sheep' },
      { id: '3', word: 'okno', meaning: 'window' },
      { id: '4', word: 'stôl', meaning: 'table' },
      { id: '5', word: 'včela', meaning: 'bee' }
    ]);
    appState.setMnemonicMapping(defaultMapping as MnemonicMapping, defaultMappingName);
    successMessage = 'Reset to default Slovak vocabulary list.';
    uploadError = '';
  }

  function handleClear() {
    appState.setWords([]);
    successMessage = 'Cleared all words.';
    uploadError = '';
  }


  function useDefaultMapping() {
    appState.setMnemonicMapping(defaultMapping as MnemonicMapping, defaultMappingName);
    successMessage = 'Switched to default mnemonic mapping.';
    uploadError = '';
  }

  // Dynamically generate gallery items from loaded mnemonic mapping
  const guideItems = $derived(() => {
    return Object.entries(appState.mnemonicMapping.mappings).map(([letter, item]) => ({
      letter,
      emoji: item.emoji,
      file: item.file,
      desc: item.description
    }));
  });
</script>

<div class="box">
  <h2 class="title is-4">Configure Slideshow</h2>

  <!-- Duration Configuration -->
  <div class="field mb-5">
    <label class="label" for="duration-input">Flip / Reveal Duration (seconds)</label>
    <div class="control is-flex is-align-items-center gap-3">
      <input
        id="duration-input"
        class="input style-input-width"
        type="number"
        min="0.5"
        max="30"
        step="0.5"
        bind:value={appState.duration}
        style="width: 100px; margin-right: 15px;"
      />
      <input
        type="range"
        min="0.5"
        max="10"
        step="0.5"
        bind:value={appState.duration}
        class="slider"
        style="flex-grow: 1;"
      />
      <span class="ml-3 tag is-info">{appState.duration}s per step</span>
    </div>
    <p class="help">Adjust the duration (in seconds) for each automatic card flip and reveal step.</p>
  </div>

  <hr />

  <!-- Zip Mapping Upload -->
  <h2 class="title is-4">Import Mnemonic Mapping</h2>
  <p class="subtitle is-6">
    Upload a <strong>.zip</strong> file containing a <code>mapping.json</code> file representing covered alphabet <code>{ALPHABET_CODE}</code>.
    The mapping can include either emoji or image files (jpg/png).
  </p>

  <div class="field mb-5">
    <div class="file has-name is-fullwidth">
      <label class="file-label" for="zip-upload-input">
        <input
          id="zip-upload-input"
          class="file-input"
          type="file"
          accept=".zip"
          bind:this={zipInput}
          onchange={handleZipUpload}
        />
        <span class="file-cta">
          <span class="file-icon">🤐</span>
          <span class="file-label"> Choose .zip mnemonic mapping file… </span>
        </span>
      </label>
    </div>
    <p class="help">Currently using mapping: <span class="tag">{appState.mnemonicMappingName}</span> 
      {#if appState.mnemonicMappingName !== defaultMappingName}
        <button class="button is-small is-outlined is-primary ml-2" onclick={useDefaultMapping}>
          Use default ({defaultMappingName})
        </button>
      {/if}
    </p>
  </div>

  <!-- Collapsible Mnemonic Image Gallery -->
  <div class="guide-box mx-auto mt-6" style="max-width: 600px;">
    <button class="button is-fullwidth" onclick={() => showGallery = !showGallery}>
      {showGallery ? 'Hide Mnemonic Image Gallery' : 'Show Mnemonic Image Gallery'}
    </button>

    {#if showGallery}
      <div class="box mt-3">
        <h4 class="title is-5 mb-3">Mnemonic Image Gallery ({appState.mnemonicMapping.alphabet})</h4>
        <p class="subtitle is-6 mb-4">
          Each word group is represented by one of 12 images acting as visual mnemonics:
        </p>
        <div class="grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 1rem;">
          {#each guideItems() as item}
            <div class="card is-flex is-align-items-center gap-3 p-2 mb-0">
              {#if item.emoji}
                <span class="is-size-2">{item.emoji}</span>
              {:else if item.file}
                <img src={item.file} alt={item.letter} style="width: 100%; height: auto; max-width: 60px; border-radius: 8px;" />
              {/if}
              <div>
                <strong>{item.letter}</strong>
                <p class="is-size-7">{item.desc}</p>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>

  <hr />

  <!-- CSV Upload and Paste -->
  <h2 class="title is-4">Upload / Paste Vocabulary CSV</h2>
  <p class="subtitle is-6">
    Provide a CSV file or paste CSV content below. CSV format should be: <code>word,meaning</code>. Optional header allowed.
  </p>

  {#if uploadError}
    <div class="notification is-danger">
      <button class="delete" aria-label="close" onclick={() => uploadError = ''}></button>
      {uploadError}
    </div>
  {/if}

  {#if successMessage}
    <div class="notification is-success">
      <button class="delete" aria-label="close" onclick={() => successMessage = ''}></button>
      {successMessage}
    </div>
  {/if}

  <div class="columns">
    <!-- File Upload -->
    <div class="column is-6">
      <div class="field">
        <label class="label" for="csv-upload-input">Upload CSV File</label>
        <div class="file has-name is-fullwidth">
          <label class="file-label" for="csv-upload-input">
            <input
              id="csv-upload-input"
              class="file-input"
              type="file"
              accept=".csv,text/csv"
              bind:this={fileInput}
              onchange={handleFileUpload}
            />
            <span class="file-cta">
              <span class="file-icon">📁</span>
              <span class="file-label"> Choose a .csv file… </span>
            </span>
          </label>
        </div>
      </div>
    </div>

    <!-- Paste Area -->
    <div class="column is-6">
      <div class="field">
        <label class="label" for="paste-csv-textarea">Or Paste CSV Content</label>
        <div class="control">
          <textarea
            id="paste-csv-textarea"
            class="textarea"
            placeholder="králik,rabbit&#13;ovca,sheep&#13;okno,window"
            rows="3"
            bind:value={pasteText}
          ></textarea>
        </div>
      </div>
      <div class="field">
        <button class="button is-link is-fullwidth" onclick={handlePasteUpload}>
          Load Pasted CSV
        </button>
      </div>
    </div>
  </div>

  <hr />

  <!-- Words List / Control -->
  <div class="is-flex is-justify-content-between is-align-items-center mb-3">
    <h3 class="title is-5 mb-0">Current Word List ({appState.words.length} items)</h3>
    <div class="buttons">
      <button class="button is-warning" onclick={handleReset}>
        Reset to Default
      </button>
      <button class="button is-danger" onclick={handleClear}>
        Clear All
      </button>
    </div>
  </div>

  {#if appState.words.length === 0}
    <div class="notification is-warning has-text-centered">
      No words are currently loaded. Upload a CSV file or paste vocabulary to start learning!
    </div>
  {:else}
    <div class="table-container" style="max-height: 300px; overflow-y: auto;">
      <table class="table is-fullwidth is-striped is-hoverable">
        <thead>
          <tr>
            <th>Word</th>
            <th>Meaning</th>
          </tr>
        </thead>
        <tbody>
          {#each appState.words as item}
            <tr>
              <td><strong>{item.word}</strong></td>
              <td>{item.meaning}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>
