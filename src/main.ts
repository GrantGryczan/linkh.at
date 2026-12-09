const MIN_LOCATION_COUNT = 2;
const MAX_OUTPUT_URL_LENGTH = 8000;
const OUTPUT_URL_PREFIX = `${location.origin}/redirect?`;

const controls = document.getElementById("controls") as HTMLDivElement;
const editOutputButton = document.getElementById(
  "edit-output-button",
) as HTMLButtonElement;
const outputUrlInput = document.getElementById(
  "output-url",
) as HTMLTextAreaElement;
const outputErrorButton = document.getElementById(
  "output-error-button",
) as HTMLButtonElement;
const outputCopyButton = document.getElementById(
  "output-copy-button",
) as HTMLButtonElement;
const outputCopyStatus = document.getElementById(
  "output-copy-status",
) as HTMLDivElement;
const outputLinkPreview = document.getElementById(
  "output-link-preview",
) as HTMLAnchorElement;
const outputLengthError = document.getElementById(
  "output-length-error",
) as HTMLDivElement;
const excessiveOutputLength = document.getElementById(
  "excessive-output-length",
) as HTMLSpanElement;
const locationsForm = document.getElementById(
  "locations-form",
) as HTMLFormElement;
const locationsSection = document.getElementById(
  "locations",
) as HTMLTableSectionElement;
const firstLocationRow = document.getElementsByClassName(
  "location",
)[0] as HTMLTableRowElement;
const editOutputDialog = document.getElementById(
  "edit-output",
) as HTMLDialogElement;
const editOutputForm = document.getElementById(
  "edit-output-form",
) as HTMLFormElement;
const editOutputUrlInput = document.getElementById(
  "edit-output-url",
) as HTMLTextAreaElement;
const editOutputCancelButton = document.getElementById(
  "edit-output-cancel-button",
) as HTMLButtonElement;

const templateLocationRow = firstLocationRow.cloneNode(
  true,
) as HTMLTableRowElement;

function createLocationRow(): HTMLTableRowElement {
  return templateLocationRow.cloneNode(true) as HTMLTableRowElement;
}

function updateLocationUrlInputs(): void {
  const seenUrls = new Set<string>();

  // Note: All URL inputs must be updated if any one is updated so ex-duplicates
  // can be set as valid.
  for (const urlInput of urlInputs) {
    // Don't let a previous custom validity affect `checkValidity`.
    urlInput.setCustomValidity("");

    if (!urlInput.checkValidity()) {
      continue;
    }

    let normalizedUrl: URL;
    try {
      normalizedUrl = new URL(urlInput.value);
    } catch {
      urlInput.setCustomValidity("Please enter a valid URL.");
      continue;
    }

    if (!normalizedUrl.href.startsWith("https://")) {
      urlInput.setCustomValidity(
        "Please enter a URL starting with 'https://'.",
      );
      continue;
    }

    if (normalizedUrl.username || normalizedUrl.password) {
      urlInput.setCustomValidity(
        "Please enter a valid URL without credentials.",
      );
      continue;
    }

    if (seenUrls.has(normalizedUrl.href)) {
      urlInput.setCustomValidity(
        "Please don't duplicate URLs. A larger weight number can be used to increase a URL's likelihood.",
      );
      continue;
    }

    seenUrls.add(normalizedUrl.href);
  }
}

function updateLocationRemoveButtons(): void {
  for (let i = 0; i < removeButtons.length; i++) {
    const removeButton = removeButtons[i];

    if (urlInputs.length > MIN_LOCATION_COUNT) {
      removeButton.disabled = false;
      continue;
    }

    const urlInput = urlInputs[i];
    const weightInput = weightInputs[i];

    const isAlreadyReset =
      urlInput.value === urlInput.defaultValue &&
      weightInput.value === weightInput.defaultValue;
    removeButton.disabled = isAlreadyReset;
  }
}

function getCommonPrefixLength(a: string, b: string): number {
  let minLength = Math.min(a.length, b.length);

  for (let i = 0; i < minLength; i++) {
    if (a[i] !== b[i]) {
      return i;
    }
  }

  return minLength;
}

function getOutputUrl(): string {
  const weightsByLocation = new Map<string, number>();

  for (let i = 0; i < urlInputs.length; i++) {
    const urlInput = urlInputs[i];
    const weightInput = weightInputs[i];

    const normalizedUrl = new URL(urlInput.value).href;
    const location = normalizedUrl.slice("https://".length);

    // String values like `2e1` must be converted to number values like `20`.
    const weight = weightInput.valueAsNumber;

    weightsByLocation.set(location, weight);
  }

  const sortedLocations = [...weightsByLocation.keys()].sort();
  const commonPrefixLengths: number[] = [];

  for (let i = 1; i < sortedLocations.length; i++) {
    const previousLocation = sortedLocations[i - 1];
    const location = sortedLocations[i];

    const commonLength = getCommonPrefixLength(previousLocation, location);
    commonPrefixLengths.push(commonLength);
  }

  const prefixLengths: number[] = [0];

  // - `1+` is 2 characters so isn't worth replacing 1.
  // - `2+` is 2 characters and harms readability so typically isn't worth
  //   replacing 2.
  const MIN_NONZERO_PREFIX_LENGTH = 3;

  for (let i = 0; i < commonPrefixLengths.length; i++) {
    const commonLength = commonPrefixLengths[i];

    if (commonLength < MIN_NONZERO_PREFIX_LENGTH) {
      prefixLengths.push(0);
      continue;
    }

    const previousPrefixLength = prefixLengths[i];
    if (previousPrefixLength) {
      // There exists a previous prefix to consider inheriting as `+`.

      const prefixLengthAbovePrevious = commonLength - previousPrefixLength;
      if (prefixLengthAbovePrevious >= 0) {
        // The previous prefix isn't too large to inherit.

        const commonLengthDigits = commonLength.toString().length;
        if (commonLengthDigits >= prefixLengthAbovePrevious) {
          // Replacing N extra characters with at least N digits before the `+`
          // is pointless.
          prefixLengths.push(previousPrefixLength);
          continue;
        }
      }
    }

    const nextCommonLength = commonPrefixLengths[i + 1] as number | undefined;
    if (nextCommonLength && nextCommonLength >= MIN_NONZERO_PREFIX_LENGTH) {
      // There exists a next prefix to consider letting inherit this one as `+`.

      const prefixLengthAboveNext = commonLength - nextCommonLength;
      if (prefixLengthAboveNext >= 0) {
        // This prefix can exclude more characters to let the next prefix
        // inherit this one and possibly save characters.

        const commonLengthDigits = commonLength.toString().length;
        const charactersInheritingSaves =
          commonLengthDigits - prefixLengthAboveNext;

        if (charactersInheritingSaves >= 0) {
          // Letting the next prefix inherit this one either saves characters or
          // improves readability by shortening prefix codes.
          prefixLengths.push(nextCommonLength);
          continue;
        }
      }
    }

    prefixLengths.push(commonLength);
  }

  const outputUrl = new URL(OUTPUT_URL_PREFIX);

  for (let i = 0; i < sortedLocations.length; i++) {
    const location = sortedLocations[i];
    const weight = weightsByLocation.get(location)!;

    const prefixLength = prefixLengths[i];
    const prefixCode = prefixLength
      ? // Note: ` ` gets encoded into `+`.
        (prefixLength === prefixLengths[i - 1] ? "" : prefixLength) + " "
      : "";
    const compressedLocation = prefixCode + location.slice(prefixLength);

    // `encodeURIComponent` isn't used because `URLSearchParams` percent-encodes
    // more characters for interoperability.
    outputUrl.searchParams.append(compressedLocation, weight.toString());
  }

  outputUrl.search = outputUrl.search
    // Leaving these characters decoded saves characters towards the URL size
    // limit and improves readability without harming interoperability.
    .replaceAll("%2F", "/")
    .replaceAll("%3F", "?")
    // Omit default weight values.
    .replace(/=1(?=&|$)/g, "");

  return outputUrl.href;
}

function updateOutput(): void {
  let isValid = locationsForm.checkValidity();
  outputErrorButton.disabled = isValid;

  const outputUrl = isValid ? getOutputUrl() : "";

  const charCountOverMax = outputUrl.length - MAX_OUTPUT_URL_LENGTH;
  if (charCountOverMax > 0) {
    isValid = false;
    excessiveOutputLength.textContent = `${charCountOverMax} character${charCountOverMax > 1 ? "s" : ""}`;
  }

  outputUrlInput.value = isValid ? outputUrl : "";
  outputUrlInput.disabled = !isValid;
  outputCopyButton.disabled = !isValid;
  outputLengthError.hidden = charCountOverMax <= 0;

  if (isValid) {
    outputLinkPreview.href = outputUrl;
    outputLinkPreview.ariaDisabled = "false";
  } else {
    outputLinkPreview.removeAttribute("href");
    outputLinkPreview.ariaDisabled = "true";
  }
}

function insertLocationRow(): void {
  const newRow = createLocationRow();

  const focusedRow = locationsSection.querySelector(".location:has(:focus)");
  if (focusedRow) {
    focusedRow.after(newRow);
  } else {
    locationsSection.append(newRow);
  }

  updateLocationRemoveButtons();
  updateOutput();

  const newInput = newRow.getElementsByTagName("input")[0];
  newInput.select();
}

function resetLocationRow(row: HTMLTableRowElement): void {
  const [urlInput, weightInput] = row.getElementsByTagName("input");

  urlInput.value = urlInput.defaultValue;
  weightInput.value = weightInput.defaultValue;

  updateLocationUrlInputs();
  updateLocationRemoveButtons();
  updateOutput();

  urlInput.select();
}

function removeLocationRow(row: HTMLTableRowElement): void {
  // TODO: Focus something else first.
  row.remove();

  updateLocationUrlInputs();
  updateLocationRemoveButtons();
  updateOutput();
}

function handleRemoveButtonClick(removeButton: HTMLButtonElement): void {
  const row = removeButton.closest(".location") as HTMLTableRowElement;

  if (urlInputs.length === MIN_LOCATION_COUNT) {
    resetLocationRow(row);
  } else {
    removeLocationRow(row);
  }
}

// This is on submit and not on button click so pressing enter from any form
// field inserts a row. Also, then the form is validated before each new row, so
// it's harder to make mistakes across many fields before realizing it.
locationsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  insertLocationRow();
});

locationsSection.addEventListener("click", (event) => {
  const target = event.target as Element;

  const removeButton = target.closest(
    ".location-remove-button",
  ) as HTMLButtonElement;
  if (removeButton) {
    handleRemoveButtonClick(removeButton);
  }
});

locationsSection.addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.name === "url") {
    updateLocationUrlInputs();
  }

  updateLocationRemoveButtons();
  updateOutput();
});

function hideCopyStatus(): void {
  outputCopyStatus.hidden = true;
  outputCopyStatus.textContent = "";
}

function showCopyStatus(text: string): void {
  if (document.activeElement !== outputCopyButton) {
    return;
  }

  outputCopyStatus.hidden = false;
  outputCopyStatus.textContent = text;
}

outputUrlInput.addEventListener("focus", () => {
  outputUrlInput.select();
});

outputErrorButton.addEventListener("click", () => {
  locationsForm.reportValidity();
});

outputCopyButton.addEventListener("blur", hideCopyStatus);

outputCopyButton.addEventListener("click", async () => {
  // ARIA live regions only announce changes, so hide the status first in case
  // the content will be the same.
  hideCopyStatus();

  try {
    await navigator.clipboard.writeText(outputUrlInput.value);
  } catch {
    showCopyStatus("Failed to copy");
    return;
  }

  showCopyStatus("Copied");
});

// At least 2 locations are required, so add a second initial row.
locationsSection.append(createLocationRow());

// These only return form element lists after appending the second row.
const urlInputs = locationsForm.elements.namedItem("url") as RadioNodeList;
const weightInputs = locationsForm.elements.namedItem(
  "weight",
) as RadioNodeList;
const removeButtons = locationsForm.elements.namedItem(
  "remove",
) as unknown as NodeListOf<HTMLButtonElement>;

editOutputButton.addEventListener("click", () => {
  editOutputUrlInput.value = outputUrlInput.value;
  editOutputDialog.showModal();
  editOutputUrlInput.select();
});

editOutputUrlInput.addEventListener("input", () => {
  // Don't let a previous custom validity affect `checkValidity`.
  editOutputUrlInput.setCustomValidity("");

  if (!editOutputUrlInput.checkValidity()) {
    return;
  }

  let url: URL;
  try {
    url = new URL(editOutputUrlInput.value);
  } catch {
    editOutputUrlInput.setCustomValidity("Please enter a valid URL.");
    return;
  }

  if (!url.href.startsWith(OUTPUT_URL_PREFIX)) {
    editOutputUrlInput.setCustomValidity(
      `Please enter a URL starting with '${OUTPUT_URL_PREFIX}'.`,
    );
    return;
  }

  if (url.searchParams.size < 2) {
    editOutputUrlInput.setCustomValidity(
      "Please enter a URL with at least 2 redirect locations.",
    );
    return;
  }
});

editOutputForm.addEventListener("submit", () => {
  const url = new URL(editOutputUrlInput.value);

  while (locationsSection.firstChild) {
    locationsSection.firstChild.remove();
  }

  let previousLocation = "";
  let previousPrefix = "";

  for (const [queryKey, queryValue] of url.searchParams) {
    const queryKeySpaceIndex = queryKey.indexOf(" ");

    let location = queryKey.slice(queryKeySpaceIndex + 1);
    let prefix = "";

    if (queryKeySpaceIndex !== -1) {
      const prefixLength = queryKey.slice(0, queryKeySpaceIndex);
      prefix = prefixLength
        ? previousLocation.slice(0, Number.parseInt(prefixLength))
        : previousPrefix;

      location = prefix + location;
    }

    previousLocation = location;
    previousPrefix = prefix;

    locationsSection.append(createLocationRow());

    const i = urlInputs.length - 1;
    urlInputs[i].value = "https://" + location;
    weightInputs[i].value = queryValue || "1";
  }

  updateLocationUrlInputs();
  updateLocationRemoveButtons();
  updateOutput();
});

editOutputCancelButton.addEventListener("click", () => {
  editOutputDialog.close();
});

controls.hidden = false;
urlInputs[0].focus({
  // Don't immediately cut off the top of the page.
  preventScroll: true,
});
