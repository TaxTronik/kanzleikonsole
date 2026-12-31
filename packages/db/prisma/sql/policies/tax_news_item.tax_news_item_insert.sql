CREATE POLICY tax_news_item_insert ON public.tax_news_item
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (source IN ( SELECT feed.url
   FROM public.rss_feed feed
  WHERE ((feed.staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND feed.active)))));
