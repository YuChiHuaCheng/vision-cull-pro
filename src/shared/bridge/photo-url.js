// Keep a Windows drive letter in the path, never in the protocol host.
export function photoUrl(path) {
    const normalized = /^[a-z]:[\\/]/i.test(path) ? '/' + path.replaceAll('\\', '/') : path;
    return 'local://' + encodeURI(normalized).replaceAll('#', '%23').replaceAll('?', '%3F');
}
