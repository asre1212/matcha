# matcha

## Auto Backup

Open **Auto Backup** in settings or notebook tools and choose a writable external folder on a supported browser. It keeps up to two distinct saved versions of journal entries, their attached photos, notebook notes and delivery receipts. Restore only after reviewing the confirmation. Existing manual backup options are unchanged.

Automatic backup files are written only to the selected folder; the web app stores the folder permission, not copies. iPhone Safari and Home Screen web apps cannot write automatically to a chosen Files folder. Use the regular manual export and **Save to Files** instead. Keep your exported files private.

## Checks

Run `node --test tests/assistant-inbox.test.cjs tests/service-worker.test.cjs tests/auto-backup-folder.test.cjs tests/delivery-cli.test.cjs` for the delivery, offline-shell and external-folder contracts.

Browser checks use Playwright and a working Chromium executable. Set `PLAYWRIGHT_MODULE` if Playwright is outside Node's module search path, and `CHROMIUM_PATH` when using an existing browser. The checks serve local synthetic fixtures; they do not access a live journal or deploy anything:

```sh
for check in assistant-inbox-ui service-worker-ui manual-update-ui backup-compatibility-ui form-rating-ui keyboard-dialog-ui ancestor-worker-ui external-folder-ui native-import-failure-ui restore-read-order-ui feature-inventory-ui; do
  node "tests/$check.test.cjs" || exit 1
done
```

These checks cover local Chromium behavior, including a mobile-size viewport. They do not establish physical iPhone or Home Screen app behavior.

External-folder tests use in-memory directory and permission-metadata doubles. The app browser test retains native Web Locks to check two tabs; these tests never select or write a real Files folder.

Native import checks model quota/readback and backup-metadata failures. Failed recovery writes attempt to restore both prior values; if storage also rejects rollback, the app reports that limitation rather than claiming an unchanged journal. These checks do not establish crash-atomic multi-key storage.

Import/restore ordering checks use memory-deferred file reads and explicit awaited state polling. Superseded selections and closed recovery dialogs stop pending work before confirmation/apply; completed restores still retain their backup behavior. CLI checks use temporary synthetic keys and packets only.
