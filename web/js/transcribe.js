// Builder tool: send one recording to Groq Whisper and show words with start/end seconds.
// The key lives only in this tab's memory. Nothing is stored and nothing goes anywhere but api.groq.com.
const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t; };

$('go').addEventListener('click', async () => {
  const key = $('key').value.trim();
  const file = $('file').files[0];
  if (!key) return status('Paste your Groq key first.');
  if (!file) return status('Pick a recording first.');
  $('go').disabled = true;
  status('Sending ' + file.name + ' to Groq. This takes a few seconds.');
  try {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    form.append('language', 'en');
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form,
    });
    if (!res.ok) { status('Groq said no (HTTP ' + res.status + '). Check the key and try again.'); return; }
    const data = await res.json();
    const lines = [];
    lines.push('FILE ' + file.name + ' DURATION ' + (data.duration ?? '?'));
    lines.push('TEXT ' + (data.text ?? ''));
    for (const s of data.segments ?? []) lines.push('SEG ' + s.start.toFixed(2) + '-' + s.end.toFixed(2) + ' ' + s.text.trim());
    lines.push('WORDS ' + (data.words ?? []).map((w) => w.word.trim() + '@' + w.start.toFixed(2) + '-' + w.end.toFixed(2)).join(' '));
    $('out').value = lines.join('\n');
    $('out-card').hidden = false;
    status('Done. Copy the result and paste it to Claude.');
  } catch {
    status('Could not reach Groq from this browser. Tell Claude and use the laptop command instead.');
  } finally {
    $('go').disabled = false;
  }
});

$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('out').value); status('Copied.'); }
  catch { $('out').select(); status('Select all and copy by hand.'); }
});
