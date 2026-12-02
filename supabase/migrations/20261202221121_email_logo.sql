-- Swap the "DH" text badge at the top of alert emails for the new houses logo
-- (a PNG served from the website, since most mail apps strip inline SVG).
-- Rewrites the live queue_email in place so nothing else in it changes.
do $$
declare
  v_def text := pg_get_functiondef('public.queue_email(text,text,text,text[],text)'::regprocedure);
  v_old text := '<span style="display:inline-block;background:#EFB13B;color:#101B2B;font-weight:bold;font-size:12px;line-height:22px;width:24px;text-align:center;border-radius:5px">DH</span>';
  v_new text := '<img src="https://csuchomski.github.io/DH-Property-Management/email-logo.png" width="24" height="24" alt="DH" style="display:inline-block;vertical-align:middle;border:0;border-radius:5px">';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'queue_email badge not found';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
