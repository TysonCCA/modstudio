// Existing Discord links using ?id= keep working with the shared public catalog.
(() => {
  'use strict';
  const url = new URL(location.href);
  const legacyId = url.searchParams.get('id');
  if (!legacyId || url.searchParams.has('mod')) return;
  url.searchParams.set('mod', legacyId);
  url.searchParams.delete('id');
  history.replaceState(null, '', url.href);
})();
