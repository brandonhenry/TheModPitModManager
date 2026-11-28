import type { LibraryMod, Listing } from "./api";

export function findLibraryRelease(
  listing: Listing | undefined,
  entry: LibraryMod,
) {
  const release = listing?.releases.find(
    (row) => row.id === (entry.release ?? "v" + entry.version),
  );
  const artifact = release?.artifacts.find(
    (file) => file.id === entry.artifact,
  );
  return release && artifact ? { release, artifact } : undefined;
}

export function findLibraryUpdate(
  listing: Listing | undefined,
  entry: LibraryMod,
) {
  const release = listing?.releases[0];
  const artifact = release?.artifacts.find(
    (file) => file.id === entry.artifact,
  );
  return release &&
    artifact &&
    ((entry.release ?? "v" + entry.version) !== release.id ||
      (entry.sha256 !== null && entry.sha256 !== artifact.sha256))
    ? { release, artifact }
    : undefined;
}
