CREATE POLICY tax_news_item_select ON public.tax_news_item
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING ((( SELECT app.client_scope() AS client_scope) IS NOT NULL));
