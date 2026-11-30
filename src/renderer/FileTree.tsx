import type { ReactNode } from "react";
import type { MarkdownFile } from "../shared/types";

interface Folder {
  files: MarkdownFile[];
  folders: Map<string, Folder>;
}

function createFolder(): Folder {
  return { files: [], folders: new Map() };
}

function renderFolder(folder: Folder, renderFile: (file: MarkdownFile) => ReactNode, expanded: boolean): ReactNode {
  return (
    <>
      {[...folder.folders]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, child]) => (
          <details className="file-folder" key={name} open={expanded || undefined}>
            <summary>{name}</summary>
            {renderFolder(child, renderFile, expanded)}
          </details>
        ))}
      {folder.files.map(renderFile)}
    </>
  );
}

export function FileTree({
  files,
  renderFile,
  expanded,
}: {
  files: MarkdownFile[];
  renderFile: (file: MarkdownFile) => ReactNode;
  expanded: boolean;
}) {
  const root = createFolder();
  for (const file of files) {
    const directories = file.path.split("/").slice(file.collection === "library" ? 0 : 1, -1);
    let folder = root;
    for (const directory of directories) {
      const child = folder.folders.get(directory) || createFolder();
      folder.folders.set(directory, child);
      folder = child;
    }
    folder.files.push(file);
  }
  return renderFolder(root, renderFile, expanded);
}
