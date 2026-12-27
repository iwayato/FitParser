import { isTauri } from '@tauri-apps/api/core';

/**
 * Saves a file: the desktop app asks where with the system dialog, the browser downloads it.
 * @param {Blob} blob
 * @param {string} name - suggested file name, with extension
 * @returns {Promise<'saved' | 'cancelled'>}
 */
export async function saveFile(blob, name) {
    if (isTauri()) {
        const [{ save }, { writeFile }] = await Promise.all([
            import('@tauri-apps/plugin-dialog'),
            import('@tauri-apps/plugin-fs'),
        ]);
        const ext = name.split('.').pop();
        // Picking a path in the dialog is what grants the app access to write it
        const path = await save({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
        if (!path) return 'cancelled';
        await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
        return 'saved';
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Revoking right away can cancel the download in Safari and Firefox
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'saved';
}
