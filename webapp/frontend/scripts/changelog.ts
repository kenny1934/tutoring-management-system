interface ChangelogItem {
  description: string;
}

interface ChangelogSection {
  title: string;
  items: ChangelogItem[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  sections: ChangelogSection[];
}

const sectionTitles = ["New Features", "Improvements", "Bug Fixes", "Performance"];

export function parseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  const lines = markdown.split(/\r?\n/);

  let currentRelease: ChangelogRelease | null = null;
  let currentSection: ChangelogSection | null = null;

  for (const line of lines) {
    // Match release header: ## [version](url) (date) or ## [version] (date) or ## version (date)
    const releaseMatch = line.match(
      /^## \[?(\d+\.\d+\.\d+)\]?(?:\([^)]*\))?\s*\((\d{4}-\d{2}-\d{2})\)/
    );
    if (releaseMatch) {
      currentRelease = {
        version: releaseMatch[1],
        date: releaseMatch[2],
        sections: [],
      };
      releases.push(currentRelease);
      currentSection = null;
      continue;
    }

    // Match section header: ### Section Name
    const sectionMatch = line.match(/^### (.+)/);
    if (sectionMatch && currentRelease) {
      // Historical notes predate the categories used on the What's New page.
      if (releases.length === 1 && !sectionTitles.includes(sectionMatch[1])) {
        throw new Error(`CHANGELOG.md ${currentRelease.version} has an unknown section "${sectionMatch[1]}". Use ${sectionTitles.join(", ")}.`);
      }
      currentSection = {
        title: sectionMatch[1],
        items: [],
      };
      currentRelease.sections.push(currentSection);
      continue;
    }

    // Older releases use several formats. Only enforce the current template on the newest one.
    if (currentRelease && releases.length === 1 && line.trim()) {
      if (!currentSection || !/^\* \*\*[^*]+\*\*: \S/.test(line)) {
        throw new Error(`CHANGELOG.md ${currentRelease.version} expects "* **Heading**: Description." under a section. Found "${line}"`);
      }
    }

    // Match list item: * description or - description
    const itemMatch = line.match(/^[*-]\s+(.+)/);
    if (itemMatch && currentSection) {
      currentSection.items.push({
        description: itemMatch[1],
      });
    }
  }

  const latest = releases[0];
  if (!latest?.sections.length || latest.sections.some(section => !section.items.length)) {
    throw new Error("The latest release in CHANGELOG.md needs at least one item in each section.");
  }
  return releases;
}
