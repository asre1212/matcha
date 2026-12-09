# matcha

## Auto Backup

Open **Auto Backup** in settings or notebook tools and choose a writable external folder on a supported browser. It keeps up to two distinct saved versions of journal entries, their attached photos, notebook notes and delivery receipts. Restore only after reviewing the confirmation. Existing manual backup options are unchanged.

Automatic backup files are written only to the selected folder; the web app stores the folder permission, not copies. iPhone Safari and Home Screen web apps cannot write automatically to a chosen Files folder. Use the regular manual export and **Save to Files** instead. Keep your exported files private.

## Recovery and write ownership

Import a native journal file before its separate photos file. Older single-file backups with inline photos still work. Merge keeps a photo already on this device when the incoming core entry has none, and keeps a nonempty notebook. Replace uses the supplied entries and notebook; a file without a notebook leaves that notebook unchanged. Delivery receipts remain through imports and erase so previously accepted deliveries are not imported again.

If an import says the previous journal is unchanged, the failed write was rolled back: resolve the storage problem before retrying the original file. If it says storage recovery could not complete, keep the original backup files, reload and check the journal before making further changes. A successful restore followed by an Auto Backup warning means the local restore completed but the external backup needs attention. Manual file restore does not require reconnecting a folder; reconnect to resume future automatic writes.

For maintenance, keep these responsibilities separate:

| Operation | Write owner and boundary |
|---|---|
| Entry add/edit/delete | `store.save` calls `saveRecoveredJournal`, then captures a backup only after a verified local save. |
| Native import, automatic restore, confirmed erase | `saveRecoveredJournal` verifies the local journal/notebook pair and attempts rollback on failure. Callers retain their distinct merge/replace/photo rules. An omitted notebook preserves it; the internal `null` sentinel removes it only for erase. |
| Ordinary notebook typing | `notebookStore.save` writes the notebook independently, after debounce or blur, then requests backup capture. It is not a journal restore transaction. |
| Assistant delivery | `JournalInbox.accept` owns entry/receipt merging and verified collection storage. Remote cleanup follows a successful local receipt save. |
| Automatic external copies | `AutoBackup.capture` owns the external-folder queue, permission checks and verified two-slot rotation. Folder metadata is separate from the journal; a backup error does not roll back a completed local edit. |

Receipt validation at adapter and storage boundaries is intentional. Keep digest verification on the original serialized automatic-backup payload, before adapter normalization. Selection cancellation prevents pending reads from applying; it cannot undo an apply that has already begun. The rollback helper is best effort, not a crash-safe or cross-tab multi-key transaction.

## Checks

Run `node --test tests/assistant-inbox.test.cjs tests/service-worker.test.cjs tests/auto-backup-folder.test.cjs tests/delivery-cli.test.cjs` for the delivery, offline-shell and external-folder contracts.

Browser checks use Playwright and a working Chromium executable. Set `PLAYWRIGHT_MODULE` if Playwright is outside Node's module search path, and `CHROMIUM_PATH` when using an existing browser. The checks serve local synthetic fixtures; they do not access a live journal or deploy anything:

```sh
for check in assistant-inbox-ui service-worker-ui manual-update-ui backup-compatibility-ui form-rating-ui keyboard-dialog-ui ancestor-worker-ui external-folder-ui native-import-failure-ui restore-read-order-ui feature-inventory-ui photo-order-ui delete-erase-failure-ui; do
  node "tests/$check.test.cjs" || exit 1
done
```

These checks cover local Chromium behavior, including a mobile-size viewport. They do not establish physical iPhone or Home Screen app behavior.

External-folder tests use in-memory directory and permission-metadata doubles. The app browser test retains native Web Locks to check two tabs; these tests never select or write a real Files folder.

Native import checks model quota/readback and backup-metadata failures. Failed recovery writes attempt to restore both prior values; if storage also rejects rollback, the app reports that limitation rather than claiming an unchanged journal. These checks do not establish crash-atomic multi-key storage.

Import/restore ordering checks use memory-deferred file reads and explicit awaited state polling. Superseded selections and closed recovery dialogs stop pending work before confirmation/apply; completed restores still retain their backup behavior. CLI checks use temporary synthetic keys and packets only.

Use `VIEWPORT_WIDTH=320` or `VIEWPORT_WIDTH=390` with `tests/keyboard-dialog-ui.test.cjs` to check the two narrow layouts. Photo checks cover overlapping processing, cancellation and pending saves. Delete/erase checks model persistent storage refusals and retry after recovery.

The release-matrix check requires an exact prior commit (`PRIOR_GIT_REF`, a full 40-character commit ID available locally) or a separate read-only prior source fixture (`PRIOR_APP_ROOT`) and a synthetic current automatic-backup file (`AUTO_ROUNDTRIP_FILE`, generated by running the external-folder check with `QA_AUTO_ENVELOPE=/absolute/path.json`). Run `node tests/release-matrix-ui.test.cjs` with those variables to exercise a real local worker update between the two served source roots, populated offline reopen, and native/automatic recovery. With `PRIOR_GIT_REF` it reads only the explicitly named shell blobs; it does not enumerate a tree or read delivery-key files. It never replaces the working source tree or deploys an app.

Narrow flow checks accept `VIEWPORT_WIDTH=280`, `320` or `390`. Set `TEXT_SCALE=2` on the feature-inventory and keyboard-dialog checks for a controlled fixture that doubles local authored CSS font declarations, including later-mounted dialog styles. This leaves the viewport and box dimensions unchanged; it is not browser zoom, OS text sizing or a WCAG conformance test. The flows check visible action clipping, import-error recovery and explicit edit/delete cancellation.
