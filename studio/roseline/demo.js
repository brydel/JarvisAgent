// Exécuté avant les modules du Board, y compris en accès direct à /v2/.
{
  const url = new URL(location.href);
  url.hash = '';
  url.searchParams.set('demo', '1');
  if (!url.searchParams.get('vue')) url.searchParams.set('vue', 'projets');
  history.replaceState(null, '', url);
}
