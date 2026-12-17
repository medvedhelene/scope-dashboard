#!/usr/bin/env python3
"""Собирает агрегаты из Metabase, GA4 и Meta Ads для дашборда -> dashboard_data.json (без PII)."""
import json
from datetime import datetime, timedelta
from pathlib import Path

from mb import request

# Stripe пишет план и период оплаты в другом виде ('base'/'month'/'year'
# вместо 'Base'/'monthly'/'yearly'), поэтому без нормализации в "Выручке по
# тарифам" плодятся дубли строк, а из MRR/продлений stripe-подписки вообще
# выпадают (там фильтр subs_period IN ('monthly','yearly')). Приводим к
# общему виду прямо в SQL.
_PERIOD = ("CASE WHEN lower(subs_period) LIKE 'month%' THEN 'monthly' "
           "WHEN lower(subs_period) LIKE 'year%' THEN 'yearly' "
           "ELSE lower(subs_period) END")
_PLAN = "initcap(plan_name)"

ONBOARDING_V2 = "2026-09-03"  # старт нового онбординга с выбором пути

QUERIES = {
    # --- Выручка и продажи ---
    "sales_daily": """
        SELECT purchase_date::text AS d,
               count(*) AS sales,
               sum(price) AS revenue
        FROM analytics.fact_sales_transactions
        WHERE status = 'success'
        GROUP BY 1 ORDER BY 1""",
    # Сырые (дата, user_id) успешных оплат — только для подсчёта уникальных
    # плательщиков за произвольный период на фронтенде (agg_users_overview
    # даёт только общий total, без разбивки по времени). Объём маленький
    # (~сотня оплат за всю историю), так что отдаём построчно как есть.
    "sales_users_daily": """
        SELECT purchase_date::text AS d, user_id
        FROM analytics.fact_sales_transactions
        WHERE status = 'success'
        ORDER BY 1""",
    "sales_monthly": """
        SELECT to_char(purchase_date, 'YYYY-MM') AS m,
               count(*) AS sales,
               sum(price) AS revenue,
               count(DISTINCT user_id) AS buyers,
               round(avg(price), 2) AS avg_check
        FROM analytics.fact_sales_transactions
        WHERE status = 'success'
        GROUP BY 1 ORDER BY 1""",
    "sales_by_plan": f"""
        SELECT {_PLAN} AS plan_name, {_PERIOD} AS subs_period, count(*) AS sales, sum(price) AS revenue
        FROM analytics.fact_sales_transactions
        WHERE status = 'success'
        GROUP BY 1, 2 ORDER BY revenue DESC""",
    "sales_by_method": """
        SELECT payment_method,
               count(*) AS attempts,
               count(*) FILTER (WHERE status = 'success') AS success,
               count(*) FILTER (WHERE status = 'failed') AS failed,
               count(*) FILTER (WHERE status = 'pending') AS pending,
               sum(price) FILTER (WHERE status = 'success') AS revenue
        FROM analytics.fact_sales_transactions
        GROUP BY 1 ORDER BY attempts DESC""",
    "sales_by_status": """
        SELECT status, count(*) AS n FROM analytics.fact_sales_transactions
        GROUP BY 1 ORDER BY n DESC""",
    "repeat_purchases": """
        SELECT purchases, count(*) AS users FROM (
            SELECT user_id, count(*) AS purchases
            FROM analytics.fact_sales_transactions
            WHERE status = 'success' GROUP BY 1) t
        GROUP BY 1 ORDER BY 1""",
    # --- Пользователи ---
    "registrations_weekly": """
        SELECT to_char(date_trunc('week', registration_date), 'YYYY-MM-DD') AS w,
               count(*) AS regs
        FROM analytics.agg_users_overview
        WHERE registration_date IS NOT NULL
        GROUP BY 1 ORDER BY 1""",
    "users_summary": """
        SELECT count(*) AS total_users,
               count(*) FILTER (WHERE total_purchases_count > 0) AS payers,
               round(sum(total_spent), 2) AS ltv_total,
               round(avg(total_spent) FILTER (WHERE total_purchases_count > 0), 2) AS arppu
        FROM analytics.agg_users_overview""",
    "plans_current": """
        SELECT coalesce(current_plan_name, 'нет плана') AS plan, count(*) AS users
        FROM analytics.agg_users_overview
        GROUP BY 1 ORDER BY users DESC""",
    "spent_distribution": """
        SELECT CASE
                 WHEN total_spent = 0 THEN '0'
                 WHEN total_spent < 25 THEN '1-24'
                 WHEN total_spent < 50 THEN '25-49'
                 WHEN total_spent < 100 THEN '50-99'
                 WHEN total_spent < 200 THEN '100-199'
                 ELSE '200+'
               END AS bucket, count(*) AS users
        FROM analytics.agg_users_overview
        WHERE total_purchases_count > 0
        GROUP BY 1""",
    # --- Маркетинг ---
    # pending_payers — пользователи источника с зависшей (не проведённой) оплатой;
    # отдельно от converted/revenue, которые считают только успешные оплаты
    "utm_sources": """
        SELECT coalesce(nullif(u.utm_source, ''), '(не задан)') AS source,
               count(*) AS visitors,
               count(u.registration_at) AS regs,
               count(*) FILTER (WHERE u.is_converted) AS converted,
               round(sum(coalesce(u.total_paid, 0)), 2) AS revenue,
               count(DISTINCT t.user_id) FILTER (WHERE t.status = 'pending') AS pending_payers
        FROM analytics.user_utm_tracking u
        LEFT JOIN analytics.fact_sales_transactions t ON t.user_id = u.user_id
        GROUP BY 1 ORDER BY visitors DESC LIMIT 12""",
    # Успешные продажи по месяцам среди пользователей с utm_source = ovva-meta
    # (это и есть трафик Meta Ads) — для KPI-плитки «Оплаты» в разделе Meta Ads
    "meta_utm_sales_monthly": """
        SELECT to_char(date_trunc('month', t.purchase_date), 'YYYY-MM') AS m,
               count(*) AS payments, round(sum(t.price), 2) AS revenue
        FROM analytics.user_utm_tracking u
        JOIN analytics.fact_sales_transactions t ON t.user_id = u.user_id AND t.status = 'success'
        WHERE u.utm_source ILIKE '%ovva%'
        GROUP BY 1 ORDER BY 1""",
    # Зависшие (pending) платежи среди трафика Meta Ads — снапшот, не по месяцам:
    # статус pending не имеет смысла резать по периоду, это текущее состояние
    "meta_utm_pending": """
        SELECT count(*) AS pending, round(sum(t.price), 2) AS amount
        FROM analytics.user_utm_tracking u
        JOIN analytics.fact_sales_transactions t ON t.user_id = u.user_id AND t.status = 'pending'
        WHERE u.utm_source ILIKE '%ovva%'""",
    # Рефералки после миграции схемы: ссылки — dim_referral_links, приведённые
    # юзеры и их оплаты — fact_referral_attribution. Клики пишутся в
    # referral_clicks, но лог сейчас пустой (баг логирования на стороне
    # продукта) — пока он пуст, берём старый счётчик из referral_links_
    # deprecated, чтобы плитка «Кликов по ссылкам» не обнулилась.
    "referral_totals": """
        SELECT (SELECT count(*) FROM analytics.dim_referral_links) AS links,
               (SELECT count(*) FROM analytics.dim_referral_links WHERE is_active) AS active,
               CASE WHEN (SELECT count(*) FROM analytics.referral_clicks) > 0
                    THEN (SELECT count(*) FROM analytics.referral_clicks)
                    ELSE (SELECT coalesce(sum(clicks_count), 0) FROM analytics.referral_links_deprecated) END AS clicks,
               (SELECT count(*) FROM analytics.fact_referral_attribution) AS regs,
               (SELECT coalesce(sum(payments_count), 0) FROM analytics.fact_referral_attribution) AS payments,
               (SELECT round(coalesce(sum(total_net_revenue), 0), 2) FROM analytics.fact_referral_attribution) AS revenue""",
    "referral_top": """
        SELECT coalesce(l.campaign_name, l.ref_code) AS campaign_name,
               (SELECT count(*) FROM analytics.referral_clicks c WHERE c.referral_link_id = l.referral_link_id) AS clicks,
               count(a.user_id) AS regs,
               coalesce(sum(a.payments_count), 0) AS payments,
               round(coalesce(sum(a.total_net_revenue), 0), 2) AS revenue
        FROM analytics.dim_referral_links l
        JOIN analytics.fact_referral_attribution a ON a.referral_link_id = l.referral_link_id
        GROUP BY l.referral_link_id, l.campaign_name, l.ref_code
        ORDER BY revenue DESC, regs DESC LIMIT 10""",
    "promo_usage": """
        SELECT coalesce(sum(apply_count), 0) AS uses FROM analytics.fact_promo_code_usage""",
    # Каталог трафиковых ссылок: UTM (агрегировано по source+medium+campaign,
    # content/term свёрнуты) + активные партнёрские реферальные ссылки.
    # Партнёр обозначается внутренним ID владельца — без персональных данных.
    # cpc и партнёрские ссылки схлопнуты в одну строку каждый — десятки отдельных
    # utm_campaign/ref_code засоряли таблицу; остальные категории (paid,
    # company_profile и т.д.) остаются как были, по одной строке на кампанию.
    "attribution_links": """
        SELECT 'UTM' AS kind,
               coalesce(nullif(utm_medium, ''), '(не задан)') AS category,
               coalesce(nullif(utm_source, ''), '(не задан)') AS partner,
               coalesce(nullif(utm_campaign, ''), '(без кампании)') AS campaign,
               sum(clicks_count) AS clicks,
               sum(registrations_count) AS regs,
               sum(payments_count) AS payments,
               round(sum(coalesce(total_revenue, 0)), 2) AS revenue,
               max(last_seen_at)::date::text AS last_activity
        FROM analytics.utm_parameters
        WHERE NOT (utm_medium = 'cpc' OR (utm_medium = 'paid' AND utm_source ILIKE 'fb'))
        GROUP BY 1, 2, 3, 4
        UNION ALL
        SELECT 'UTM', 'cpc', '(все источники)', 'вся платная реклама Meta (cpc и paid/fb — один канал)',
               sum(clicks_count), sum(registrations_count), sum(payments_count),
               round(sum(coalesce(total_revenue, 0)), 2), max(last_seen_at)::date::text
        FROM analytics.utm_parameters
        WHERE utm_medium = 'cpc' OR (utm_medium = 'paid' AND utm_source ILIKE 'fb')
        UNION ALL
        SELECT 'Партнёрская', 'referral', '(все партнёры)', 'все реферальные ссылки',
               CASE WHEN (SELECT count(*) FROM analytics.referral_clicks) > 0
                    THEN (SELECT count(*) FROM analytics.referral_clicks)
                    ELSE (SELECT coalesce(sum(clicks_count), 0) FROM analytics.referral_links_deprecated) END,
               count(*), coalesce(sum(payments_count), 0),
               round(coalesce(sum(total_net_revenue), 0), 2),
               max(coalesce(last_payment_at, registered_at))::date::text
        FROM analytics.fact_referral_attribution
        ORDER BY revenue DESC, regs DESC""",
    # --- Активация до/после нового онбординга ---
    # ONBOARDING_V2 — дата, с которой заработал новый онбординг с выбором
    # пути (первые события user_signed_up / onboarding_started в PostHog и
    # analytics.onboarding_events — 2026-09-03). Берём только тех, у кого
    # 7-дневное окно уже закрылось. «Активация» = подключил брокера ИЛИ
    # создал ручную позицию: после релиза 88% выбирают ручной журнал, и
    # метрика «только подключение» перестала отражать реальность.
    "activation_by_era": """
        WITH f AS (
          SELECT u.user_id, u.registered_at,
            CASE WHEN u.registered_at >= 'ONBOARDING_V2' THEN 'post' ELSE 'pre' END era,
            CASE WHEN t.utm_source ILIKE '%meta%' OR t.utm_source ILIKE '%ovva%' THEN 'meta-ads' ELSE 'other' END src,
            (SELECT min(occurred_at) FROM analytics.trading_account_creation_events e WHERE e.user_id=u.user_id AND e.occurred_at>=u.registered_at) f_create,
            (SELECT min(occurred_at) FROM analytics.trading_account_connection_events e WHERE e.user_id=u.user_id AND e.occurred_at>=u.registered_at) f_conn,
            (SELECT min(occurred_at) FROM analytics.journal_manual_position_creation_events e WHERE e.user_id=u.user_id AND e.occurred_at>=u.registered_at) f_manual,
            (SELECT min(occurred_at) FROM analytics.journal_sync_events e WHERE e.user_id=u.user_id AND e.occurred_at>=u.registered_at) f_sync
          FROM analytics.agg_users_overview u
          LEFT JOIN analytics.user_utm_tracking t ON t.user_id=u.user_id
          WHERE u.registered_at >= '2026-07-01' AND u.registered_at < current_date - 7)
        SELECT era, src, count(*) AS n,
          count(*) FILTER (WHERE f_create <= registered_at + interval '7 days') AS created7,
          count(*) FILTER (WHERE f_conn <= registered_at + interval '7 days') AS conn7,
          count(*) FILTER (WHERE f_manual <= registered_at + interval '7 days') AS manual7,
          count(*) FILTER (WHERE f_conn <= registered_at + interval '7 days' OR f_manual <= registered_at + interval '7 days') AS any7,
          count(*) FILTER (WHERE f_sync <= registered_at + interval '7 days') AS sync7
        FROM f GROUP BY 1, 2 ORDER BY 1, 2""",
    "activation_weekly": """
        WITH f AS (
          SELECT u.user_id, u.registered_at,
            (SELECT min(occurred_at) FROM analytics.trading_account_connection_events e WHERE e.user_id=u.user_id AND e.occurred_at>=u.registered_at) f_conn,
            (SELECT min(occurred_at) FROM analytics.journal_manual_position_creation_events e WHERE e.user_id=u.user_id AND e.occurred_at>=u.registered_at) f_manual
          FROM analytics.agg_users_overview u
          WHERE u.registered_at >= '2026-06-15' AND u.registered_at < current_date - 7)
        SELECT to_char(date_trunc('week', registered_at), 'YYYY-MM-DD') AS w, count(*) AS n,
          count(*) FILTER (WHERE f_conn <= registered_at + interval '7 days') AS conn7,
          count(*) FILTER (WHERE f_conn <= registered_at + interval '7 days' OR f_manual <= registered_at + interval '7 days') AS any7
        FROM f GROUP BY 1 ORDER BY 1""",
    # Воронка нового онбординга по выбранному пути (analytics.onboarding_events).
    # auto:   выбрал -> начал попытку подключения -> подключил -> увидел first value -> завершил
    # manual: выбрал -> создал ручной акаунт -> добавил сделку -> завершил ручной онбординг
    "onboarding_paths": """
        WITH ch AS (SELECT onboarding_id, properties->>'path' AS path FROM analytics.onboarding_events
                    WHERE event_type = 'onboarding_path_selected' GROUP BY 1, 2),
        ev AS (SELECT onboarding_id, event_type FROM analytics.onboarding_events GROUP BY 1, 2)
        SELECT ch.path, count(*) AS chosen,
          count(*) FILTER (WHERE ch.path='auto'   AND EXISTS (SELECT 1 FROM ev WHERE ev.onboarding_id=ch.onboarding_id AND ev.event_type='connection_attempt_started')
                        OR ch.path='manual' AND EXISTS (SELECT 1 FROM ev WHERE ev.onboarding_id=ch.onboarding_id AND ev.event_type='manual_account_created')) AS step1,
          count(*) FILTER (WHERE ch.path='auto'   AND EXISTS (SELECT 1 FROM ev WHERE ev.onboarding_id=ch.onboarding_id AND ev.event_type='account_connected')
                        OR ch.path='manual' AND EXISTS (SELECT 1 FROM ev WHERE ev.onboarding_id=ch.onboarding_id AND ev.event_type='manual_trade_added')) AS step2,
          count(*) FILTER (WHERE ch.path='auto'   AND EXISTS (SELECT 1 FROM ev WHERE ev.onboarding_id=ch.onboarding_id AND ev.event_type='onboarding_completed')
                        OR ch.path='manual' AND EXISTS (SELECT 1 FROM ev WHERE ev.onboarding_id=ch.onboarding_id AND ev.event_type='manual_onboarding_completed')) AS step3
        FROM ch GROUP BY 1 ORDER BY 2 DESC""",
    "connection_attempts": """
        SELECT coalesce(properties->>'result', '?') AS result, coalesce(properties->>'error_code', '') AS error_code,
               count(*) AS attempts, count(DISTINCT onboarding_id) AS users
        FROM analytics.onboarding_events WHERE event_type = 'connection_attempt_result'
        GROUP BY 1, 2 ORDER BY 3 DESC""",
    # --- Баннеры: справочник + лог показов (dim_banners, fact_banner_views) ---
    # views_count в dim_banners — все показы; fact_banner_views — строка на
    # показ (banner_id, user_id, viewed_at), из неё берём уникальных и дни.
    "banners_meta": """
        SELECT id AS banner_id, header_text, status, view_type, views_count,
               start_at::date::text AS start_date, end_at::date::text AS end_date
        FROM analytics.dim_banners ORDER BY id""",
    "banner_views_summary": """
        SELECT banner_id, count(*) AS views, count(DISTINCT user_id) AS unique_users
        FROM analytics.fact_banner_views GROUP BY 1 ORDER BY 1""",
    "banner_views_daily": """
        SELECT banner_id, viewed_at::date::text AS d,
               count(*) AS views, count(DISTINCT user_id) AS users
        FROM analytics.fact_banner_views GROUP BY 1, 2 ORDER BY 2, 1""",
    # --- Продуктовые события ---
    "events_weekly": """
        WITH ev AS (
            SELECT 'Синк журнала' AS kind, occurred_at FROM analytics.journal_sync_events
            UNION ALL SELECT 'AI-запросы', occurred_at FROM analytics.ai_message_request_events
            UNION ALL SELECT 'Подключение аккаунта', occurred_at FROM analytics.trading_account_connection_events
            UNION ALL SELECT 'Ручные позиции', occurred_at FROM analytics.journal_manual_position_creation_events
            UNION ALL SELECT 'Экспорт XLSX', occurred_at FROM analytics.journal_xlsx_download_events
            -- заметки: создание + теги; папки исключены — автосоздаются при регистрации
            UNION ALL SELECT 'Заметки', occurred_at FROM analytics.note_creation_events
            UNION ALL SELECT 'Заметки', occurred_at FROM analytics.note_tag_creation_events
        )
        SELECT to_char(date_trunc('week', occurred_at), 'YYYY-MM-DD') AS w,
               kind, count(*) AS n
        FROM ev GROUP BY 1, 2 ORDER BY 1""",
    "sync_by_market": """
        SELECT coalesce(market, '(не указан)') AS market, count(*) AS syncs,
               count(DISTINCT user_id) AS users
        FROM analytics.journal_sync_events
        GROUP BY 1 ORDER BY syncs DESC""",
    "connections_by_provider": """
        SELECT provider, count(*) AS connections, count(DISTINCT user_id) AS users
        FROM analytics.trading_account_connection_events
        GROUP BY 1 ORDER BY connections DESC""",
    # Заметки за всю историю (с февраля 2024) — отдельно от прочих событий продукта,
    # у которых трекинг стартовал только в июне 2026. Папки не считаем — системный шум.
    "notes_monthly": """
        SELECT to_char(date_trunc('month', occurred_at), 'YYYY-MM') AS m,
               count(*) AS notes, count(DISTINCT user_id) AS users
        FROM analytics.note_creation_events
        GROUP BY 1 ORDER BY 1""",
    # Сводка по всем событийным таблицам продукта (все фичи, что вообще трекаются).
    # note_folder_creation_events сюда не включаем — автосоздание при регистрации,
    # не действие пользователя, см. README.
    "feature_events_summary": """
        SELECT 'Синк журнала' AS feat, count(*) AS n, count(DISTINCT user_id) AS users
        FROM analytics.journal_sync_events
        UNION ALL SELECT 'Подключение аккаунта', count(*), count(DISTINCT user_id)
        FROM analytics.trading_account_connection_events
        UNION ALL SELECT 'Создание торг. аккаунта', count(*), count(DISTINCT user_id)
        FROM analytics.trading_account_creation_events
        UNION ALL SELECT 'Ручные позиции', count(*), count(DISTINCT user_id)
        FROM analytics.journal_manual_position_creation_events
        UNION ALL SELECT 'Экспорт XLSX', count(*), count(DISTINCT user_id)
        FROM analytics.journal_xlsx_download_events
        UNION ALL SELECT 'AI-запросы', count(*), count(DISTINCT user_id)
        FROM analytics.ai_message_request_events
        UNION ALL SELECT 'Заметки: создание', count(*), count(DISTINCT user_id)
        FROM analytics.note_creation_events
        UNION ALL SELECT 'Заметки: теги', count(*), count(DISTINCT user_id)
        FROM analytics.note_tag_creation_events
        UNION ALL SELECT 'Применение промокода', count(*), count(DISTINCT user_id)
        FROM analytics.promocode_apply_events
        UNION ALL SELECT 'Смена периода в настройках', count(*), count(DISTINCT user_id)
        FROM analytics.settings_overall_period_creation_events
        UNION ALL SELECT 'Управление виджетами', count(*), count(DISTINCT user_id)
        FROM analytics.dashboard_manage_widgets_button_click_events
        UNION ALL SELECT 'Шеринг дневной статистики', count(*), count(DISTINCT user_id)
        FROM analytics.daily_stats_sharing_button_click_events
        UNION ALL SELECT 'Копирование ссылки share', count(*), count(DISTINCT user_id)
        FROM analytics.share_copy_link_button_click_events
        UNION ALL SELECT 'Скачивание share', count(*), count(DISTINCT user_id)
        FROM analytics.share_download_button_click_events
        ORDER BY n DESC""",
    # --- Дневные разрезы для глобального фильтра периода ---
    "pay_attempts_daily": """
        SELECT purchase_date::text AS d, payment_method,
               count(*) FILTER (WHERE status = 'success') AS success,
               count(*) FILTER (WHERE status = 'pending') AS pending,
               count(*) FILTER (WHERE status = 'failed') AS failed
        FROM analytics.fact_sales_transactions
        GROUP BY 1, 2 ORDER BY 1""",
    "plan_daily": f"""
        SELECT purchase_date::text AS d, {_PLAN} AS plan_name, {_PERIOD} AS subs_period,
               count(*) AS sales, sum(price) AS revenue
        FROM analytics.fact_sales_transactions
        WHERE status = 'success'
        GROUP BY 1, 2, 3 ORDER BY 1""",
    # Воронка по месяцу регистрации: шаги — «когда-либо» для юзеров этой когорты
    "funnel_by_month": """
        SELECT to_char(date_trunc('month', u.registration_date), 'YYYY-MM') AS m,
               count(*) AS registered,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.trading_account_creation_events e WHERE e.user_id = u.user_id)) AS created,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.trading_account_connection_events e WHERE e.user_id = u.user_id)) AS connected,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.fact_sales_transactions t
                   WHERE t.user_id = u.user_id AND t.status = 'success')) AS paid
        FROM analytics.agg_users_overview u
        WHERE u.registration_date IS NOT NULL
        GROUP BY 1 ORDER BY 1""",
    # --- Подписочная экономика ---
    # MRR: снапшот активных подписок на конец каждого месяца (для текущего — на сегодня)
    "mrr_monthly": f"""
        WITH subs AS (
            SELECT purchase_date AS d, {_PERIOD} AS subs_period, price
            FROM analytics.fact_sales_transactions
            WHERE status = 'success' AND {_PERIOD} IN ('monthly', 'yearly')
        ), months AS (
            SELECT least((date_trunc('month', gs) + interval '1 month' - interval '1 day')::date,
                         CURRENT_DATE) AS me
            FROM generate_series((SELECT date_trunc('month', min(d)) FROM subs),
                                 date_trunc('month', CURRENT_DATE), interval '1 month') gs
        )
        SELECT to_char(me, 'YYYY-MM') AS m,
               count(*) FILTER (WHERE subs_period = 'monthly') AS monthly_subs,
               count(*) FILTER (WHERE subs_period = 'yearly') AS yearly_subs,
               round(sum(CASE WHEN subs_period = 'monthly' THEN price ELSE price / 12 END), 2) AS mrr
        FROM months
        JOIN subs ON subs.d <= me
            AND subs.d + (CASE WHEN subs_period = 'monthly'
                               THEN interval '1 month' ELSE interval '1 year' END) > me
        GROUP BY 1 ORDER BY 1""",
    # Продления: месячная подписка считается продлённой, если тот же юзер успешно
    # оплатил ещё раз в течение 45 дней после покупки
    "renewals_monthly": f"""
        WITH m AS (
            SELECT user_id, purchase_date AS d
            FROM analytics.fact_sales_transactions
            WHERE status = 'success' AND {_PERIOD} = 'monthly'
        )
        SELECT to_char(d + interval '1 month', 'YYYY-MM') AS due_month,
               count(*) AS due,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.fact_sales_transactions t2
                   WHERE t2.user_id = m.user_id AND t2.status = 'success'
                     AND t2.purchase_date > m.d
                     AND t2.purchase_date <= m.d + interval '45 days'
               )) AS renewed
        FROM m
        WHERE d + interval '1 month' <= CURRENT_DATE
        GROUP BY 1 ORDER BY 1""",
    # Когорты: продажи в fact начинаются с конца ноября 2025, более старые когорты
    # показывать нельзя — их ранние оплаты не попали в таблицу
    "cohort_conversion": """
        WITH fp AS (
            SELECT user_id, min(purchase_date) AS first_pay
            FROM analytics.fact_sales_transactions
            WHERE status = 'success' GROUP BY 1
        )
        SELECT to_char(date_trunc('month', u.registration_date), 'YYYY-MM') AS cohort,
               count(*) AS users,
               count(*) FILTER (WHERE fp.first_pay <= u.registration_date + 7) AS pay7,
               count(*) FILTER (WHERE fp.first_pay <= u.registration_date + 30) AS pay30,
               count(*) FILTER (WHERE fp.first_pay <= u.registration_date + 90) AS pay90,
               count(fp.first_pay) AS pay_ever
        FROM analytics.agg_users_overview u
        LEFT JOIN fp ON fp.user_id = u.user_id
        WHERE u.registration_date >= '2025-11-01'
        GROUP BY 1 ORDER BY 1""",
    "time_to_value": """
        WITH firsts AS (
            SELECT u.user_id, u.registered_at,
                   (SELECT min(occurred_at) FROM analytics.trading_account_creation_events e
                    WHERE e.user_id = u.user_id) AS f_create,
                   (SELECT min(occurred_at) FROM analytics.trading_account_connection_events e
                    WHERE e.user_id = u.user_id) AS f_conn,
                   (SELECT min(occurred_at) FROM analytics.journal_sync_events e
                    WHERE e.user_id = u.user_id) AS f_sync
            FROM analytics.agg_users_overview u
            WHERE u.registered_at IS NOT NULL
        ), fp AS (
            SELECT user_id, min(purchase_date) AS first_pay
            FROM analytics.fact_sales_transactions
            WHERE status = 'success' GROUP BY 1
        )
        SELECT
          round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM f_create - registered_at) / 86400)
                 FROM firsts WHERE f_create >= registered_at AND registered_at >= '2026-01-01')::numeric, 2) AS med_create_d,
          round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM f_conn - registered_at) / 86400)
                 FROM firsts WHERE f_conn >= registered_at AND registered_at >= '2026-01-01')::numeric, 2) AS med_conn_d,
          round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM f_sync - registered_at) / 86400)
                 FROM firsts WHERE f_sync >= registered_at AND registered_at >= '2026-06-15')::numeric, 2) AS med_sync_d,
          (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY fp.first_pay - u.registration_date)
           FROM fp JOIN analytics.agg_users_overview u USING (user_id)
           WHERE fp.first_pay >= u.registration_date AND u.registration_date >= '2025-11-01') AS med_pay_d,
          (SELECT round(100.0 * count(*) FILTER (WHERE f_conn <= registered_at + interval '7 days') / count(*), 1)
           FROM firsts
           WHERE registered_at >= CURRENT_DATE - interval '97 days'
             AND registered_at < CURRENT_DATE - interval '7 days') AS activation7_pct""",
    "stuck_pending": """
        SELECT payment_method, count(*) AS n, round(sum(price), 2) AS amount,
               min(purchase_date)::text AS oldest
        FROM analytics.fact_sales_transactions
        WHERE status = 'pending'
        GROUP BY 1 ORDER BY amount DESC""",
    # --- Воронка ---
    "funnel": """
        SELECT
          (SELECT count(*) FROM analytics.agg_users_overview) AS registered,
          (SELECT count(DISTINCT user_id) FROM analytics.trading_account_creation_events) AS created_account,
          (SELECT count(DISTINCT user_id) FROM analytics.trading_account_connection_events) AS connected,
          (SELECT count(DISTINCT user_id) FROM analytics.journal_sync_events) AS synced,
          (SELECT count(DISTINCT user_id) FROM analytics.fact_sales_transactions WHERE status = 'success') AS paid""",
}


# --- Миграция схемы Metabase (сентябрь 2026) --------------------------------
# fact_sales_transactions -> fact_sales, но история по mono/overpay/whitepay в
# новую таблицу ещё не перелита (там пока только Stripe, ~11 оплат; бэкфил
# запланирован). Поэтому «продажи» = новая fact_sales + строки старой таблицы
# (_deprecated) только по тем способам оплаты, которых в новой ещё нет. Когда
# бэкфил дойдёт, старая часть выключится сама (NOT EXISTS), правок не надо.
# CTE отдаёт колонки в прежних именах (purchase_date, price, subs_period,
# plan_name), поэтому остальные запросы остались как были.
# Выручка (price) для успешных — amount_paid (что реально заплатил клиент),
# для остальных статусов — list_price (сумма, которая «висела»).
_SALES_CTE = """sales AS (
    SELECT coalesce(n.paid_date, n.created_at::date) AS purchase_date, n.user_id, n.status,
           CASE WHEN n.status = 'success' THEN n.amount_paid ELSE n.list_price END AS price,
           n.payment_method, initcap(n.plan) AS plan_name, n.period AS subs_period,
           n.utm_source, n.utm_medium, n.utm_campaign
    FROM analytics.fact_sales n
    UNION ALL
    SELECT o.purchase_date, o.user_id, o.status, o.price, o.payment_method,
           initcap(o.plan_name), o.subs_period, o.utm_source, o.utm_medium, o.utm_campaign
    FROM analytics.fact_sales_transactions_deprecated o
    WHERE NOT EXISTS (SELECT 1 FROM analytics.fact_sales n2 WHERE n2.payment_method = o.payment_method)
)"""


def _with_sales(sql):
    body = sql.strip()
    if body[:4].upper() == "WITH":
        return "WITH " + _SALES_CTE + ",\n" + body[4:]
    return "WITH " + _SALES_CTE + "\n" + body


for _k, _sql in list(QUERIES.items()):
    QUERIES[_k] = _sql = _sql.replace("ONBOARDING_V2", ONBOARDING_V2)
    if "fact_sales_transactions" in _sql:
        QUERIES[_k] = _with_sales(_sql.replace("analytics.fact_sales_transactions", "sales"))


# Начало трекинга GA4 на сайте scope360.io
GA4_START = "2024-04-01"


def _ga4_daily(property_id):
    """date/sessions/totalUsers/screenPageViews -> список дневных строк с датой YYYY-MM-DD."""
    import ga4

    rows = ga4.rows_to_table(ga4.report({
        "dimensions": [{"name": "date"}],
        "metrics": [{"name": "sessions"}, {"name": "totalUsers"}, {"name": "screenPageViews"}],
        "dateRanges": [{"startDate": GA4_START, "endDate": "today"}],
        "orderBys": [{"dimension": {"dimensionName": "date"}}],
        "limit": 100000,
    }, property_id=property_id))
    for r in rows:
        d = datetime.strptime(r["date"], "%Y%m%d").date()
        r["date"] = d.isoformat()
        r["sessions"] = int(r["sessions"])
        r["totalUsers"] = int(r["totalUsers"])
        r["screenPageViews"] = int(r["screenPageViews"])
    return rows


def _bucket_weekly(daily):
    weekly = {}
    for r in daily:
        d = datetime.strptime(r["date"], "%Y-%m-%d").date()
        wk = (d - timedelta(days=d.weekday())).isoformat()  # понедельник, как date_trunc('week') в Postgres
        o = weekly.setdefault(wk, {"w": wk, "sessions": 0, "users": 0, "pageviews": 0})
        o["sessions"] += r["sessions"]
        o["users"] += r["totalUsers"]
        o["pageviews"] += r["screenPageViews"]
    return [weekly[k] for k in sorted(weekly)]


def _bucket_monthly(daily):
    monthly = {}
    for r in daily:
        m = r["date"][:7]
        o = monthly.setdefault(m, {"m": m, "sessions": 0, "users": 0})
        o["sessions"] += r["sessions"]
        o["users"] += r["totalUsers"]
    return [monthly[k] for k in sorted(monthly)]


# Явно нерелевантный трафик для таблицы UTM: dev-окружение и спам-рефереры
# (аномальный users/sessions — типичный паттерн реферального спам-бота в GA4).
UTM_JUNK_SOURCES = {"localhost:5173", "goggle"}
# GA4 сам ставит эти плейсхолдеры, когда параметр не пришёл — не настоящие кампании,
# схлопываем их в один "(не указано)" в рамках одного source×medium.
UTM_AUTO_PLACEHOLDERS = {"(not set)", "(referral)", "(organic)", "(direct)"}
# У этих источников есть отдельная детальная секция дашборда — здесь достаточно
# одной суммарной строки, разбивку по конкретным кампаниям смотреть там.
UTM_SUMMARIZE_SOURCES = {"ovva-meta": "все кампании — см. «Платный трафик (Meta Ads)» выше"}
# Короткие домены-редиректоры, которые непонятны без пояснения
UTM_SOURCE_LABEL = {"t.co": "t.co (ссылки из X/Twitter)"}
# Свои узнаваемые каналы — вместо обезличенного medium ("соцсети", "переход с
# сайта") показываем, что это на самом деле по бизнес-контексту
UTM_CHANNEL_OVERRIDE = {("ig", None): "Instagram Scope", ("youtube", "vlog_to_scope"): "Vlog Man"}


def _channel_override(source, campaign):
    return UTM_CHANNEL_OVERRIDE.get((source, campaign)) or UTM_CHANNEL_OVERRIDE.get((source, None))


def _clean_utm_campaigns(rows):
    grouped = {}
    for r in rows:
        source = r["sessionSource"]
        medium = r["sessionMedium"]
        campaign = r["sessionCampaignName"].replace("+", " ")
        content = r.get("sessionManualAdContent", "(not set)")

        if source in UTM_JUNK_SOURCES:
            continue
        # cpc/meta и ovva-meta/cpc — один и тот же Meta Ads трафик, разошедшийся
        # из-за непоследовательной UTM-разметки на части ссылок
        if source == "cpc" and medium == "meta":
            source, medium = "ovva-meta", "cpc"
        if campaign in UTM_AUTO_PLACEHOLDERS:
            # utm_campaign пуст — берём utm_content, если он содержательный
            # (напр. у Instagram bio-ссылок кампания не проставлена, а content — да)
            campaign = content if content not in UTM_AUTO_PLACEHOLDERS else "(не указано)"
        if source in UTM_SUMMARIZE_SOURCES:
            campaign = UTM_SUMMARIZE_SOURCES[source]
        if source == "bit.ly":
            campaign = "без UTM в ссылке — конкретный источник не определить"
        medium = _channel_override(source, campaign) or medium
        source = UTM_SOURCE_LABEL.get(source, source)

        key = (source, medium, campaign)
        o = grouped.setdefault(key, {
            "sessionSource": source, "sessionMedium": medium, "sessionCampaignName": campaign,
            "sessions": 0, "totalUsers": 0,
        })
        o["sessions"] += int(r["sessions"])
        o["totalUsers"] += int(r["totalUsers"])

    # Сортируем по пользователям, а не по сессиям: у бот/спам-трафика сессий
    # много, а живых людей мало — так реальные каналы всплывают наверх сами.
    return sorted(grouped.values(), key=lambda r: r["totalUsers"], reverse=True)[:18]


def fetch_ga4():
    """Веб-аналитика GA4: лендинг scope360.io (до логина) + приложение (после логина)."""
    import ga4

    landing_daily = _ga4_daily(ga4.PROPERTY_ID)
    app_daily = _ga4_daily(ga4.PROPERTY_ID_APP)

    ga4_channels = ga4.rows_to_table(ga4.report({
        "dimensions": [{"name": "sessionDefaultChannelGroup"}],
        "metrics": [{"name": "sessions"}, {"name": "totalUsers"}, {"name": "engagementRate"}],
        "dateRanges": [{"startDate": GA4_START, "endDate": "today"}],
        "orderBys": [{"metric": {"metricName": "sessions"}, "desc": True}],
    }))
    for r in ga4_channels:
        r["sessions"] = int(r["sessions"])
        r["totalUsers"] = int(r["totalUsers"])
        r["engagementRate"] = round(float(r["engagementRate"]) * 100, 1)

    ga4_top_pages = ga4.rows_to_table(ga4.report({
        "dimensions": [{"name": "pagePath"}],
        "metrics": [{"name": "screenPageViews"}, {"name": "totalUsers"}],
        "dateRanges": [{"startDate": GA4_START, "endDate": "today"}],
        "orderBys": [{"metric": {"metricName": "screenPageViews"}, "desc": True}],
        "limit": 10,
    }))
    for r in ga4_top_pages:
        r["screenPageViews"] = int(r["screenPageViews"])
        r["totalUsers"] = int(r["totalUsers"])

    # UTM по всем сессиям лендинга (source/medium/campaign читаются GA4 из URL
    # перехода — работает независимо от того, что ссылки идут через bitly:
    # bitly просто редиректит на адрес с уже проставленными utm_* параметрами).
    # Полное покрытие трафика, в отличие от utm_sources в БД (там только 5.6%
    # пользователей — метка пишется в аккаунт лишь при регистрации).
    ga4_utm_campaigns = ga4.rows_to_table(ga4.report({
        "dimensions": [{"name": "sessionSource"}, {"name": "sessionMedium"}, {"name": "sessionCampaignName"},
                       {"name": "sessionManualAdContent"}],
        "metrics": [{"name": "sessions"}, {"name": "totalUsers"}],
        "dateRanges": [{"startDate": GA4_START, "endDate": "today"}],
        "orderBys": [{"metric": {"metricName": "sessions"}, "desc": True}],
        "limit": 50,
    }))
    ga4_utm_campaigns = _clean_utm_campaigns(ga4_utm_campaigns)

    # Google Ads (YouTube): расходы и клики приходят в GA4 после связки
    # аккаунта Google Ads с property лендинга (с 1 ноября 2026, без бэкфилла).
    google_ads_daily = []
    try:
        for r in ga4.rows_to_table(ga4.report({
            "dimensions": [{"name": "date"}, {"name": "sessionGoogleAdsCampaignName"}],
            "metrics": [{"name": "advertiserAdCost"}, {"name": "advertiserAdClicks"},
                        {"name": "advertiserAdImpressions"}, {"name": "sessions"}],
            "dateRanges": [{"startDate": "2026-10-25", "endDate": "today"}],
            "limit": 1000,
        })):
            if r["sessionGoogleAdsCampaignName"] == "(not set)":
                continue
            d = r["date"]
            google_ads_daily.append({
                "date": f"{d[:4]}-{d[4:6]}-{d[6:]}",
                "campaign": r["sessionGoogleAdsCampaignName"].replace("\xa0", " "),
                "spend": round(float(r["advertiserAdCost"]), 2),
                "clicks": int(float(r["advertiserAdClicks"])),
                "impressions": int(float(r["advertiserAdImpressions"])),
                "sessions": int(r["sessions"]),
            })
    except SystemExit as e:
        print(f"Google Ads via GA4: {e}")

    return {
        "google_ads_daily": google_ads_daily,
        "ga4_sessions_weekly": _bucket_weekly(landing_daily),
        "ga4_sessions_monthly": _bucket_monthly(landing_daily),
        "ga4_app_sessions_weekly": _bucket_weekly(app_daily),
        "ga4_app_sessions_monthly": _bucket_monthly(app_daily),
        "ga4_channels": ga4_channels,
        "ga4_top_pages": ga4_top_pages,
        "ga4_utm_campaigns": ga4_utm_campaigns,
    }



# Сигнальные события воронки Terminal (уникальные люди, достигшие шага когда-либо).
TERMINAL_FUNNEL = [
    ("terminal_app_opened", "Открыл Terminal"),
    ("terminal_signin_modal_opened", "Открыл окно входа"),
    ("terminal_signin_method_selected", "Выбрал способ входа"),
    ("$identify", "Вошёл в аккаунт"),
    ("terminal_connect_account_opened", "Открыл подключение счёта"),
    ("terminal_connect_method_selected", "Выбрал способ подключения"),
    ("terminal_account_first_data_shown", "Увидел данные счёта"),
    ("terminal_order_ticket_opened", "Открыл форму ордера"),
    ("terminal_order_submitted", "Отправил ордер"),
]
# Шумные технические события не показываем в «что делают пользователи».
TERMINAL_NOISE = (
    "terminal_api_error", "terminal_socket_state_changed", "terminal_web_vitals_reported",
    "terminal_clock_skew_warning_shown", "terminal_replay_session", "terminal_order_latency_measured",
    "terminal_app_opened", "terminal_error_toast_shown",
)


def fetch_terminal():
    """Аналитика Scope360 Terminal из отдельного проекта PostHog (только боевой хост terminal.scope360.io)."""
    import posthog_terminal as pt

    if not pt.configured():
        raise RuntimeError("POSTHOG_TERMINAL_* не заполнены в .env")
    E = "properties.$host = 'terminal.scope360.io'"   # боевой терминал; localhost/stage отсекаем
    AUTHED = "match(distinct_id, '^[0-9]+$')"

    daily = [
        {"d": r[0], "visitors": r[1], "signed_in": r[2], "orders": r[3], "errors": r[4]}
        for r in pt.hogql(f"""
            SELECT toString(toDate(timestamp)) d,
                   uniqIf(person_id, event = 'terminal_app_opened') visitors,
                   uniqIf(person_id, {AUTHED}) signed_in,
                   countIf(event = 'terminal_order_submitted') orders,
                   countIf(event = 'terminal_api_error') errors
            FROM events WHERE {E} GROUP BY d ORDER BY d""")
    ]

    funnel = []
    for ev, label in TERMINAL_FUNNEL:
        ev_cond = "event = '$identify'" if ev == "$identify" else f"event = '{ev}'"
        n = pt.hogql(f"SELECT uniq(person_id) FROM events WHERE {E} AND {ev_cond}")[0][0]
        funnel.append({"event": ev, "label": label, "users": n})

    noise = ", ".join(f"'{e}'" for e in TERMINAL_NOISE)
    events = [
        {"event": r[0], "users": r[1], "count": r[2]}
        for r in pt.hogql(f"""
            SELECT event, uniq(person_id) u, count() c FROM events
            WHERE {E} AND event LIKE 'terminal_%' AND event NOT IN ({noise})
            GROUP BY event ORDER BY u DESC, c DESC LIMIT 25""")
    ]

    summary_row = pt.hogql(f"""
        SELECT uniqIf(person_id, event = 'terminal_app_opened'),
               uniqIf(person_id, {AUTHED}),
               uniqIf(person_id, event = 'terminal_account_first_data_shown'),
               uniqIf(person_id, event = 'terminal_order_submitted'),
               countIf(event = 'terminal_order_submitted'),
               uniqIf(person_id, {AUTHED} AND timestamp >= now() - interval 1 day),
               uniqIf(person_id, {AUTHED} AND timestamp >= now() - interval 7 day),
               uniqIf(person_id, {AUTHED} AND timestamp >= now() - interval 30 day),
               toString(toDate(min(timestamp)))
        FROM events WHERE {E}""")[0]
    summary = [{
        "visitors": summary_row[0], "signed_in": summary_row[1], "connected": summary_row[2],
        "order_users": summary_row[3], "orders": summary_row[4],
        "dau": summary_row[5], "wau": summary_row[6], "mau": summary_row[7], "since": summary_row[8],
    }]

    countries = [
        {"country": r[0], "users": r[1]}
        for r in pt.hogql(f"""
            SELECT properties.$geoip_country_code c, uniq(person_id) u FROM events
            WHERE {E} AND event = 'terminal_app_opened' AND c != ''
            GROUP BY c ORDER BY u DESC LIMIT 12""")
    ]
    devices = [
        {"device": r[0] or "—", "users": r[1]}
        for r in pt.hogql(f"""
            SELECT properties.$device_type d, uniq(person_id) u FROM events
            WHERE {E} AND event = 'terminal_app_opened' GROUP BY d ORDER BY u DESC""")
    ]
    utm = [
        {"source": r[0], "campaign": r[1], "users": r[2]}
        for r in pt.hogql(f"""
            SELECT coalesce(nullIf(properties.first_utm_source, ''), '(без метки)') s,
                   coalesce(nullIf(properties.first_utm_campaign, ''), '') c, uniq(person_id) u
            FROM events WHERE {E} AND event = 'terminal_app_opened'
            GROUP BY s, c ORDER BY u DESC LIMIT 15""")
    ]
    errors = [
        {"code": r[0], "count": r[1], "users": r[2]}
        for r in pt.hogql(f"""
            SELECT properties.error_code c, count() n, uniq(person_id) u FROM events
            WHERE {E} AND event = 'terminal_api_error' GROUP BY c ORDER BY n DESC LIMIT 8""")
    ]
    connect_methods = [
        {"method": r[0], "users": r[1]}
        for r in pt.hogql(f"""
            SELECT properties.method m, uniq(person_id) u FROM events
            WHERE {E} AND event = 'terminal_connect_method_selected' GROUP BY m ORDER BY u DESC""")
    ]
    orders_by_type = [
        {"side": r[0], "order_type": r[1], "count": r[2], "users": r[3]}
        for r in pt.hogql(f"""
            SELECT properties.side s, properties.order_type t, count() n, uniq(person_id) u FROM events
            WHERE {E} AND event = 'terminal_order_submitted' GROUP BY s, t ORDER BY n DESC""")
    ]
    return {
        "terminal_summary": summary, "terminal_daily": daily, "terminal_funnel": funnel,
        "terminal_events": events, "terminal_countries": countries, "terminal_devices": devices,
        "terminal_utm": utm, "terminal_errors": errors, "terminal_connect_methods": connect_methods,
        "terminal_orders": orders_by_type,
    }


TERMINAL_MB_KEYS = ("terminal_mb_summary", "terminal_mb_modes", "terminal_mb_daily", "terminal_mb_hypothesis",
                    "terminal_mb_latency", "terminal_mb_rejections", "terminal_mb_retention")


def fetch_terminal_mb():
    """Продуктовая аналитика Terminal из его Metabase (БД Terminal Postgres, схема analytics): demo/live, ордера, позиции."""
    import mb_terminal as mt
    if not mt.configured():
        return {}
    q = mt.query
    summary = q("""
        SELECT (SELECT count(*) FROM analytics.terminal_activation) signed_in,
               (SELECT count(connected_at) FROM analytics.terminal_activation) connected,
               (SELECT count(first_order_at) FROM analytics.terminal_activation) ordered,
               (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes_sign_in_to_connect)
                  FROM analytics.terminal_activation WHERE minutes_sign_in_to_connect >= 0) med_connect_min,
               (SELECT count(DISTINCT user_id) FROM analytics.terminal_orders WHERE mode='live') live_users,
               (SELECT count(DISTINCT user_id) FROM analytics.terminal_orders WHERE mode='demo') demo_users,
               (SELECT max(n)::float / sum(n) FROM (SELECT count(*) n FROM analytics.terminal_orders
                  WHERE mode='demo' AND source='terminal' GROUP BY user_id) t) top_demo_share,
               (SELECT sum(panics) FROM analytics.terminal_protection_daily) panics,
               (SELECT sum(stops_set_or_moved) FROM analytics.terminal_protection_daily WHERE mode='live') stops_live,
               (SELECT max(occurred_at) FROM analytics.terminal_events) last_event""")
    modes = q("""
        SELECT mode, source, count(*) orders, count(DISTINCT user_id) users,
               sum(was_filled::int) filled, sum(was_canceled::int) canceled
        FROM analytics.terminal_orders GROUP BY 1, 2 ORDER BY 1, 3 DESC""")
    daily = q("""
        SELECT to_char(day, 'YYYY-MM-DD') d, mode, users, events, users_who_ordered
        FROM analytics.terminal_daily_activity WHERE mode IN ('live','demo') AND day >= current_date - 60 ORDER BY 1""")
    hyp = q("""
        SELECT to_char(week, 'YYYY-MM-DD') w, mode, positions_opened, in_terminal, terminal_share_pct, users, users_in_terminal
        FROM analytics.terminal_hypothesis_weekly ORDER BY 1""")
    latency = q("""
        SELECT mode, count(*) n,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_total_ms) p50,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_total_ms) p95,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_exchange_ms) ex_p50
        FROM analytics.terminal_events WHERE latency_total_ms > 0 AND mode IN ('live','demo') GROUP BY 1""")
    rej = q("""
        SELECT mode, reject_class, count(*) n, count(DISTINCT user_id) users
        FROM analytics.terminal_rejections WHERE mode IN ('live','demo') GROUP BY 1, 2 ORDER BY 3 DESC""")
    ret = q("""
        SELECT sum(cohort_size) cohort, sum(back_d1) d1, sum(back_d7) d7, sum(back_d30) d30,
               sum(cohort_size) FILTER (WHERE cohort_day <= current_date - 30) cohort30
        FROM analytics.terminal_retention""")
    return {
        "terminal_mb_summary": summary, "terminal_mb_modes": modes, "terminal_mb_daily": daily,
        "terminal_mb_hypothesis": hyp, "terminal_mb_latency": latency, "terminal_mb_rejections": rej,
        "terminal_mb_retention": ret,
    }


# Начало реальных трат в рекламном кабинете Meta
META_START = "2026-03-01"
# Название результата рекламных кампаний (objective = COMPLETE REG)
META_RESULT_ACTION = "complete_registration"
# Второй ключевой ивент пикселя — лиды (обращения), из Events Manager
META_LEAD_ACTION = "lead"


def fetch_meta():
    """Платный трафик Meta Ads: динамика, креативы, гео, плейсменты.

    date_preset=maximum с breakdowns у Meta Insights API нестабилен на длинных
    интервалах (иногда отдаёт нулевой spend) — поэтому для гео/плейсментов
    берём надёжное окно last_90d, а не всю историю.
    """
    import time
    import meta

    def insights_nonzero(*args, account=None, retries=4, **kwargs):
        """Meta Insights иногда отдаёт spend=0/impressions=0 при непустых actions —
        воспроизводимый глюк API на длинных интервалах. Перезапрашиваем.

        account: если задан (dict {"id", "token"}) — запрос только по этому
        кабинету, а не по всем сразу (см. meta.ACCOUNTS)."""
        def _fetch():
            if account:
                return meta.insights(*args, account_id=account["id"], token=account["token"], **kwargs)
            return meta.insights_all_accounts(*args, **kwargs)
        rows = _fetch()
        for _ in range(retries):
            if sum(float(r.get("spend", 0)) for r in rows) > 0 or not rows:
                return rows
            time.sleep(12)
            rows = _fetch()
        return rows

    def insights_monthly(fields, breakdowns):
        """Разбивка по дням помесячными окнами, по каждому кабинету отдельно.
        На date_preset=maximum старый кабинет отдавал по странам/плейсментам пустой
        spend за март–июль (гео занижалось в 3–4 раза), а помесячно данные полные."""
        import calendar
        from datetime import date
        out = []
        today = date.today()
        y, m = int(META_START[:4]), int(META_START[5:7])
        while (y, m) <= (today.year, today.month):
            last = calendar.monthrange(y, m)[1]
            tr = {"since": f"{y}-{m:02d}-01", "until": f"{y}-{m:02d}-{last:02d}"}
            for acc in meta.ACCOUNTS:
                for attempt in range(4):
                    try:
                        out.extend(meta.insights(fields, breakdowns=breakdowns, time_range=tr, time_increment=1,
                                                 account_id=acc["id"], token=acc["token"]))
                        break
                    except Exception as e:  # нестабильный JSON/лимиты Meta — повторяем
                        if attempt == 3:
                            raise RuntimeError(f"Meta {acc['id']} {tr['since']}: {e}")
                        time.sleep(3)
            m += 1
            if m > 12:
                y, m = y + 1, 1
        return out

    # Креативы считаем по всем кабинетам кроме первого: старый (Scope 360)
    # заблокирован Meta и содержит только историю.
    CREATIVE_ACCOUNTS = meta.ACCOUNTS[1:] or meta.ACCOUNTS

    # Внимание: если запросить spend/impressions/clicks и actions ОДНИМ вызовом
    # с time_increment=1 на длинном интервале — Meta воспроизводимо отдаёт
    # spend=impressions=clicks=0 (actions при этом приходят нормально). Баг именно
    # в этой комбинации полей; разносим на два вызова и склеиваем по дате.
    daily_stats_raw = insights_nonzero(["spend", "impressions", "clicks"], date_preset="maximum", time_increment=1)
    daily_actions_raw = insights_nonzero(["actions"], date_preset="maximum", time_increment=1)
    # По нескольким кабинетам на одну дату приходит по строке за кабинет — суммируем
    regs_by_date = {}
    leads_by_date = {}
    for r in daily_actions_raw:
        regs_by_date[r["date_start"]] = regs_by_date.get(r["date_start"], 0) + int(meta.action_value(r, META_RESULT_ACTION))
        leads_by_date[r["date_start"]] = leads_by_date.get(r["date_start"], 0) + int(meta.action_value(r, META_LEAD_ACTION))

    daily_by_date = {}
    for r in daily_stats_raw:
        if r["date_start"] < META_START:
            continue
        o = daily_by_date.setdefault(r["date_start"], {"spend": 0.0, "impressions": 0, "clicks": 0})
        o["spend"] += float(r.get("spend", 0))
        o["impressions"] += int(r.get("impressions", 0))
        o["clicks"] += int(r.get("clicks", 0))
    daily = [
        {"date": d, "spend": round(o["spend"], 2), "impressions": o["impressions"], "clicks": o["clicks"],
         "regs": regs_by_date.get(d, 0), "leads": leads_by_date.get(d, 0)}
        for d, o in sorted(daily_by_date.items())
    ]

    weekly = {}
    monthly = {}
    for r in daily:
        d = datetime.strptime(r["date"], "%Y-%m-%d").date()
        wk = (d - timedelta(days=d.weekday())).isoformat()
        m = r["date"][:7]
        for bucket, key in ((weekly, wk), (monthly, m)):
            o = bucket.setdefault(key, {"spend": 0.0, "impressions": 0, "clicks": 0, "regs": 0, "leads": 0})
            o["spend"] += r["spend"]; o["impressions"] += r["impressions"]
            o["clicks"] += r["clicks"]; o["regs"] += r["regs"]; o["leads"] += r["leads"]
    meta_spend_weekly = [{"w": k, **{kk: round(vv, 2) if kk == "spend" else vv for kk, vv in v.items()}}
                         for k, v in sorted(weekly.items())]
    meta_spend_monthly = [{"m": k, **{kk: round(vv, 2) if kk == "spend" else vv for kk, vv in v.items()}}
                          for k, v in sorted(monthly.items())]


    # Гео/плейсменты/демография/креативы — раньше брались фиксированным окном
    # last_90d (без разбивки по дням), поэтому переключатель периода на вкладке
    # на них не влиял. Теперь тянем с time_increment=1 (день + нужный breakdown)
    # за всю историю и отдаём как есть — фронтенд сам агрегирует по выбранному
    # периоду, как уже делает с meta_spend_monthly/adsKpi.
    geo_raw = insights_monthly(["spend", "impressions", "clicks", "actions"], ["country"])
    geo_by_key = {}
    for r in geo_raw:
        if r["date_start"] < META_START:
            continue
        key = (r["date_start"], r.get("country", "??"))
        o = geo_by_key.setdefault(key, {"spend": 0.0, "impressions": 0, "clicks": 0, "regs": 0, "leads": 0})
        o["spend"] += float(r.get("spend", 0))
        o["impressions"] += int(r.get("impressions", 0))
        o["clicks"] += int(r.get("clicks", 0))
        o["regs"] += int(meta.action_value(r, META_RESULT_ACTION))
        o["leads"] += int(meta.action_value(r, META_LEAD_ACTION))
    meta_geo = [
        {"date": d, "country": c, "spend": round(o["spend"], 2), "impressions": o["impressions"],
         "clicks": o["clicks"], "regs": o["regs"], "leads": o["leads"]}
        for (d, c), o in sorted(geo_by_key.items())
    ]

    # Только платформа (Instagram/Facebook/Threads) — без разбивки по ленте/сторис/рилс
    placement_raw = insights_monthly(["spend", "impressions", "clicks"], ["publisher_platform"])
    PLATFORM_NAMES = {"facebook": "Facebook", "instagram": "Instagram", "threads": "Threads",
                      "messenger": "Messenger", "audience_network": "Audience Network"}
    placement_by_key = {}
    for r in placement_raw:
        if r["date_start"] < META_START:
            continue
        platform = PLATFORM_NAMES.get(r.get("publisher_platform", "?"), r.get("publisher_platform", "?"))
        key = (r["date_start"], platform)
        o = placement_by_key.setdefault(key, {"spend": 0.0, "impressions": 0, "clicks": 0})
        o["spend"] += float(r.get("spend", 0))
        o["impressions"] += int(r.get("impressions", 0))
        o["clicks"] += int(r.get("clicks", 0))
    meta_placement = [
        {"date": d, "platform": p, "spend": round(o["spend"], 2), "impressions": o["impressions"], "clicks": o["clicks"]}
        for (d, p), o in sorted(placement_by_key.items())
    ]

    # Возраст + пол аудитории — единственная разбивка, которая у Meta Insights
    # воспроизводимо падает "Service temporarily unavailable" при связке
    # breakdowns=[age,gender] + time_increment (день ИЛИ неделя, проверено),
    # хотя тот же breakdown без time_increment отдаётся стабильно. Поэтому
    # вместо ежедневных строк берём 4 фиксированных снимка — по одному на
    # каждую кнопку периода на вкладке — и фронтенд выбирает нужный сам,
    # без арифметики по дням (кроме adsPreset='custom', для него нет снимка,
    # берём ближайший — last_90d).
    GENDER_NAMES = {"male": "Мужчины", "female": "Женщины", "unknown": "Не указан"}
    today_str = datetime.now().date().isoformat()
    month_start = today_str[:7] + "-01"
    demo_windows = {
        "month": {"time_range": {"since": month_start, "until": today_str}},
        "30": {"date_preset": "last_30d"},
        "90": {"date_preset": "last_90d"},
        # date_preset="maximum" может утянуть данные раньше META_START — тот
        # же кабинет мог быть активен и до начала надёжного трекинга.
        "all": {"time_range": {"since": META_START, "until": today_str}},
    }
    meta_demographics = {}
    for preset_key, window in demo_windows.items():
        rows = insights_nonzero(
            ["spend", "impressions", "clicks"], breakdowns=["age", "gender"],
            date_preset=window.get("date_preset"), time_range=window.get("time_range"),
        )
        by_key = {}
        for r in rows:
            key = (r.get("age", "?"), GENDER_NAMES.get(r.get("gender", "?"), "Не указан"))
            o = by_key.setdefault(key, {"spend": 0.0, "impressions": 0, "clicks": 0})
            o["spend"] += float(r.get("spend", 0))
            o["impressions"] += int(r.get("impressions", 0))
            o["clicks"] += int(r.get("clicks", 0))
        meta_demographics[preset_key] = [
            {"age": age, "gender": gender, "spend": round(o["spend"], 2),
             "impressions": o["impressions"], "clicks": o["clicks"]}
            for (age, gender), o in sorted(by_key.items())
        ]

    # Креативы — тоже по дням, чтобы топ-12 по расходам пересчитывался под
    # выбранный период на фронтенде, а не показывал всегда всю историю.
    creatives_daily_raw = []
    ad_token = {}
    for acc in CREATIVE_ACCOUNTS:
        rows = insights_nonzero(
            ["ad_id", "ad_name", "campaign_name", "spend", "impressions", "clicks", "actions"],
            level="ad", date_preset="maximum", time_increment=1, account=acc,
        )
        for r in rows:
            ad_token[r.get("ad_id")] = acc["token"]
        creatives_daily_raw.extend(rows)
    creatives_by_key = {}
    creative_meta = {}
    for r in creatives_daily_raw:
        if r["date_start"] < META_START:
            continue
        ad_id = r.get("ad_id")
        key = (r["date_start"], ad_id)
        o = creatives_by_key.setdefault(key, {"spend": 0.0, "impressions": 0, "clicks": 0, "regs": 0, "leads": 0})
        o["spend"] += float(r.get("spend", 0))
        o["impressions"] += int(r.get("impressions", 0))
        o["clicks"] += int(r.get("clicks", 0))
        o["regs"] += int(meta.action_value(r, META_RESULT_ACTION))
        o["leads"] += int(meta.action_value(r, META_LEAD_ACTION))
        creative_meta[ad_id] = {"ad_name": r.get("ad_name", "(без имени)"), "campaign_name": r.get("campaign_name", "")}
    meta_creatives_daily = [
        {"date": d, "ad_id": ad_id, **creative_meta.get(ad_id, {}), **{kk: (round(vv, 2) if kk == "spend" else vv) for kk, vv in o.items()}}
        for (d, ad_id), o in sorted(creatives_by_key.items())
    ]
    # Все ad_id с картинкой креатива — тянем один раз, фронтенд сам решает,
    # какие 12 показать по расходам за выбранный период.
    creative_thumbnails = {
        ad_id: meta.ad_creative_thumbnail(ad_id, token=ad_token[ad_id])
        for ad_id in creative_meta
    }

    return {
        "meta_spend_weekly": meta_spend_weekly,
        "meta_spend_monthly": meta_spend_monthly,
        "meta_creatives": meta_creatives_daily,
        "meta_creative_thumbnails": creative_thumbnails,
        "meta_geo": meta_geo,
        "meta_placement": meta_placement,
        "meta_demographics": meta_demographics,
    }


# Все продуктовые события из PostHog, кроме $identify/nav_tab_selected (уже
# в воронке ниже) и $set/$web_vitals (техническая телеметрия, не действие
# пользователя). Используется и для топ-списка на Userflow, и как источник
# чисел для сгруппированных карточек "Дальше: вовлечённость".
POSTHOG_ENGAGEMENT_EVENTS = [
    ("$identify", "Зарегистрировался"),
    ("trading_account_add_clicked", "Клик «подключить аккаунт»"),
    ("api_connect_cta_clicked", "Клик «подключить API»"),
    ("trade_opened", "Открыл сделку"),
    ("manual_trade_added", "Добавил сделку вручную"),
    ("manual_trade_creation_started", "Начал создание сделки"),
    ("note_created", "Создал заметку"),
    ("note_block_added", "Добавил блок в заметку"),
    ("note_tag_created", "Создал тег заметки"),
    ("note_folder_created", "Создал папку заметок"),
    ("ai_chat_opened", "Открыл AI-чат"),
    ("ai_message_sent", "Отправил сообщение AI"),
    ("portfolio_created", "Создал портфель"),
    ("content_shared", "Поделился контентом"),
    ("app_store_link_clicked", "Клик по ссылке на app store"),
    ("settings_tab_selected", "Открыл вкладку настроек"),
    ("settings_empty_state_cta_clicked", "Клик по пустому состоянию настроек"),
    ("platform_setting_updated", "Изменил настройку платформы"),
    ("risk_rule_updated", "Обновил risk-правило"),
    ("workspace_switched", "Переключил workspace"),
    ("profile_field_updated", "Изменил поле профиля"),
    ("profile_picture_updated", "Обновил аватар"),
    ("external_auth_credentials_managed", "Управлял внешними credentials"),
    ("notification_preference_toggled", "Переключил уведомления"),
    ("calendar_day_viewed", "Открыл день в календаре"),
    ("calendar_month_navigated", "Пролистал месяц в календаре"),
    ("date_range_selected", "Выбрал диапазон дат"),
    ("data_refreshed", "Обновил данные вручную"),
    ("dashboard_widget_view_toggled", "Переключил вид виджета"),
    ("dashboard_layout_toggled", "Изменил layout дашборда"),
    ("dashboard_widgets_managed", "Настроил набор виджетов"),
    ("journal_view_mode_changed", "Сменил режим просмотра журнала"),
    ("journal_mode_switched", "Переключил режим журнала"),
    ("journal_summary_toggled", "Показал/скрыл summary журнала"),
    ("journal_filters_opened", "Открыл фильтры журнала"),
    ("journal_column_added", "Добавил колонку журнала"),
    ("manual_journal_empty_state_shown", "Увидел пустой ручной журнал"),
    ("trade_detail_block_added", "Добавил блок в детали сделки"),
    ("trade_detail_column_added", "Добавил колонку в детали сделки"),
    ("trade_template_selected", "Выбрал шаблон сделки"),
    ("account_deletion_requested", "Запросил удаление аккаунта"),
    ("$dead_click", "Мёртвый клик (без реакции интерфейса)"),
    ("$dead_swipe", "Мёртвый свайп (без реакции интерфейса)"),
    # Добавлены продуктовой командой позже (онбординг, trial, оплата) —
    # закрывают прежние "нет данных PostHog" на карте.
    ("user_signed_up", "Зарегистрировался (форма)"),
    ("onboarding_started", "Начал онбординг"),
    ("onboarding_path_selected", "Выбрал ветку онбординга"),
    ("onboarding_resumed", "Вернулся в онбординг"),
    ("manual_onboarding_completed", "Завершил ручной онбординг"),
    ("manual_account_created", "Создал ручной аккаунт"),
    ("promo_code_resolved", "Промокод обработан"),
    ("trial_checkout_started", "Начал оформление trial/оплаты"),
    ("trial_started", "Trial активирован"),
    ("referral_link_copied", "Скопировал реферальную ссылку"),
    ("demo_mode_clicked", "Клик «демо-режим»"),
    ("item_favorited", "Добавил в избранное"),
    ("trade_template_saved", "Сохранил шаблон сделки"),
    ("dashboard_widget_settings_opened", "Открыл настройки виджета"),
    # Управление подпиской — выкачены на прод позже, живых событий пока 0,
    # но чтобы цифры появились сами, как только кто-то пройдёт этот флоу.
    ("plan_change_clicked", "Клик «сменить план»"),
    ("cancellation_support_clicked", "Клик «Get support» при отмене"),
    ("cancellation_continued", "Продолжил отмену"),
    ("cancellation_reason_submitted", "Указал причину отмены"),
    ("cancellation_kept", "Передумал (Keep Base plan)"),
    ("cancellation_aborted", "Передумал (Stay with Scope360)"),
    ("subscription_cancelled", "Подписка отменена"),
    ("plan_reupgrade_link_clicked", "Клик «вернуть план»"),
    ("subscription_reactivation_clicked", "Клик «реактивировать»"),
    ("subscription_reactivated", "Подписка реактивирована"),
    ("account_deletion_flow_started", "Начал удаление аккаунта"),
    ("account_deletion_verification_requested", "Подтвердил причину удаления"),
    ("account_deletion_confirmed", "Удаление аккаунта завершено"),
    # Новый демо-режим и рекомендации по навигации — появились в проекте
    # позже остальных, у событий уже есть свойства (is_demo_mode,
    # entry_point, source_feature, feature, cta, current_screen, plan).
    ("demo_mode_entered", "Вошёл в демо-режим"),
    ("connect_api_modal_shown", "Увидел модалку «подключить API»"),
    ("connect_api_modal_cta_clicked", "Клик в модалке «подключить API»"),
    ("demo_gated_feature_blocked", "Уткнулся в фичу, закрытую в демо"),
    ("demo_banner_exit_clicked", "Закрыл баннер демо-режима"),
    ("nav_recommendation_selected", "Выбрал рекомендацию в навигации"),
    # Баннеры в приложении и новая инструментация онбординга/подключения
    # (onboarding_id, attempt_id, path, init_mode, is_demo_mode).
    ("banner_clicked", "Клик по баннеру"),
    ("banner_dismissed", "Закрыл баннер"),
    ("promocode_activated", "Активировал промокод"),
    ("purchase_base", "Купил Base (Stripe)"),
    ("nav_recommendation_dismissed", "Отклонил рекомендацию в навигации"),
    ("onboarding_completed", "Онбординг завершён"),
    ("first_value_shown", "Показана первая ценность"),
    ("onboarding_insight_next_clicked", "Клик «дальше» в инсайтах онбординга"),
    ("account_connected", "Аккаунт подключён"),
    ("connection_manager_opened", "Открыл Connection Manager"),
    ("connection_manager_retained", "Остался в Connection Manager"),
    ("connection_attempt_started", "Начал попытку подключения"),
    ("connection_attempt_result", "Результат попытки подключения"),
    ("connection_attempt_observed", "Наблюдение за попыткой подключения"),
    ("connection_retry_started", "Повторил попытку подключения"),
]

# Воронка, уже определённая продуктовой командой в самом PostHog
# (Insight «Конверсия: регистрация → трейд») — берём те же шаги.
POSTHOG_FUNNEL_STEPS = [
    ("$identify", "Зарегистрировался"),
    ("nav_tab_selected", "Открыл раздел приложения"),
    ("trade_opened", "Открыл сделку"),
]


def fetch_posthog():
    import posthog

    funnel_raw = posthog.funnel(POSTHOG_FUNNEL_STEPS)
    posthog_funnel = [
        {
            "name": r.get("custom_name") or r.get("name"),
            "count": r.get("count", 0),
            "median_conversion_sec": r.get("median_conversion_time"),
        }
        for r in funnel_raw
    ]

    counts = posthog.trends([ev for ev, _ in POSTHOG_ENGAGEMENT_EVENTS])
    posthog_events = [
        {"event": ev, "name": name, "count": counts.get(ev, 0)}
        for ev, name in POSTHOG_ENGAGEMENT_EVENTS
    ]
    posthog_events.sort(key=lambda r: r["count"], reverse=True)

    # DAU/WAU/MAU по nav_tab_selected — единственное событие, которое стабильно
    # фиксирует «зашёл в приложение» (не завязано на конкретную фичу).
    # Web Analytics ($pageview/$autocapture) и Error Tracking ($exception)
    # в проекте не инструментированы (0 событий за всё время) — раздела для
    # них нет, показывать было бы нечего. Retention пока тоже не показателен:
    # трекинг большинства событий начался считанные недели назад, кривая
    # почти сплошь нулевая — вернёмся к ней, когда накопится история.
    posthog_activity = posthog.active_users("nav_tab_selected")

    # Разбивка trial-воронки по плану (Base/Pro) и сумме — из properties
    # сырых событий (provider=stripe, plan.code/amount_cents), не через
    # TrendsQuery: план — вложенный объект, агрегировать его напрямую нельзя.
    posthog_trial_by_plan = []
    # trial_checkout_started несёт полный объект plan {id, code, name, amount_cents,
    # currency}; trial_started — только plan_id (число). Строим id -> plan
    # по чекаутам и используем для обоих шагов.
    checkout_events = posthog.raw_events("trial_checkout_started", limit=500)
    plan_by_id = {}
    for e in checkout_events:
        plan = (e.get("properties") or {}).get("plan") or {}
        if plan.get("id") is not None:
            plan_by_id[plan["id"]] = plan

    for step_event, step_name in [("trial_checkout_started", "Начал оформление"), ("trial_started", "Trial активирован")]:
        events = checkout_events if step_event == "trial_checkout_started" else posthog.raw_events(step_event, limit=500)
        by_plan = {}
        for e in events:
            props = e.get("properties", {})
            plan = props.get("plan") or plan_by_id.get(props.get("plan_id")) or {}
            code = plan.get("code") or "неизвестно"
            o = by_plan.setdefault(code, {"plan": plan.get("name") or code, "count": 0, "amount": 0.0, "currency": plan.get("currency", "usd")})
            o["count"] += 1
            o["amount"] += (plan.get("amount_cents") or 0) / 100
        for code, o in by_plan.items():
            posthog_trial_by_plan.append({"step": step_name, "plan_code": code, **o})

    # Онбординг-события недавно обросли серверными properties, которых
    # раньше не было (onboarding_id, path, init_mode, applied) — теперь
    # можно различить применение/пропуск промокода и auto/manual-ветку,
    # а не только посчитать событие целиком.
    promo_events = posthog.raw_events("promo_code_resolved", limit=500)
    promo_applied = sum(1 for e in promo_events if (e.get("properties") or {}).get("applied") is True)
    promo_skipped = sum(1 for e in promo_events if (e.get("properties") or {}).get("applied") is False)

    path_events = posthog.raw_events("onboarding_path_selected", limit=500)
    path_split: dict = {}
    for e in path_events:
        p = (e.get("properties") or {}).get("path") or "неизвестно"
        path_split[p] = path_split.get(p, 0) + 1

    # Баннеры: событий «показан» пока нет (только клик и закрытие), поэтому
    # CTR посчитать нельзя — отдаём клики/закрытия по каждому banner_id.
    banner_rows = {}
    banner_daily = {}
    for ev_name, field in (("banner_clicked", "clicks"), ("banner_dismissed", "dismissals")):
        for e in posthog.raw_events(ev_name, limit=500):
            pr = e.get("properties") or {}
            key = pr.get("banner_id")
            o = banner_rows.setdefault(key, {
                "banner_id": key, "header": pr.get("banner_header_text") or "(без заголовка)",
                "link": pr.get("button_link"), "clicks": 0, "dismissals": 0,
                "demo_events": 0, "first_seen": e["timestamp"][:10], "last_seen": e["timestamp"][:10],
            })
            o[field] += 1
            if pr.get("is_demo_mode"):
                o["demo_events"] += 1
            ts = e["timestamp"][:10]
            o["first_seen"] = min(o["first_seen"], ts)
            o["last_seen"] = max(o["last_seen"], ts)
            dd = banner_daily.setdefault((key, ts), {"banner_id": key, "d": ts, "clicks": 0, "dismissals": 0})
            dd[field] += 1
    posthog_banners = sorted(banner_rows.values(), key=lambda r: r["clicks"] + r["dismissals"], reverse=True)
    posthog_banner_daily = sorted(banner_daily.values(), key=lambda r: (r["d"], str(r["banner_id"])))

    posthog_onboarding_props = {
        "promo_applied": promo_applied,
        "promo_skipped": promo_skipped,
        "path_split": path_split,
    }

    return {
        "posthog_funnel": posthog_funnel,
        "posthog_events": posthog_events,
        "posthog_activity": posthog_activity,
        "posthog_trial_by_plan": posthog_trial_by_plan,
        "posthog_onboarding_props": posthog_onboarding_props,
        "posthog_banners": posthog_banners,
        "posthog_banner_daily": posthog_banner_daily,
    }


def fetch_clarity():
    """Microsoft Clarity — API отдаёт только срез за последние 3 дня и без
    истории. Свою историю копим сами: каждый запуск дописываем снимок в
    clarity_history.json (одна запись на календарную дату, при повторных
    запусках за день перезаписываем — к концу дня цифра «устаканивается»).
    История начинает набираться только с первого запуска, задним числом
    достать нельзя."""
    import clarity
    snap = clarity.summary(3)
    try:
        pages = clarity.pages_friction(3)
    except Exception as e:
        print(f"Clarity pages: {e}")
        pages = []

    hist_path = Path(__file__).with_name("clarity_history.json")
    hist = {}
    if hist_path.exists():
        try:
            hist = {r["date"]: r for r in json.loads(hist_path.read_text())}
        except Exception:
            hist = {}
    today = datetime.now().date().isoformat()
    hist[today] = {
        "date": today,
        "sessions": snap["sessions"],
        "distinct_users": snap["distinct_users"],
        "avg_scroll_depth": snap["avg_scroll_depth"],
        "active_time_min": snap["active_time_min"],
        "dead_clicks": snap["dead_clicks"]["count"],
        "dead_clicks_pct": snap["dead_clicks"]["sessions_pct"],
        "rage_clicks": snap["rage_clicks"]["count"],
        "rage_clicks_pct": snap["rage_clicks"]["sessions_pct"],
        "quick_backs": snap["quick_backs"]["count"],
        "script_errors": snap["script_errors"]["count"],
        "error_clicks": snap["error_clicks"]["count"],
    }
    history = [hist[k] for k in sorted(hist)]
    hist_path.write_text(json.dumps(history, ensure_ascii=False, indent=1))

    return {"clarity": snap, "clarity_history": history, "clarity_pages": pages}


# --- А/В тестирование -------------------------------------------------------
# Таблицы экспериментов (fact_experiment_assignments, fact_billing_checkout_
# started, fact_sale_experiments + billing_* колонки в fact_sales) сначала
# появились только на STAGE (database 2), на проде (database 3) их ещё нет.
# Пробуем прод; если там таблиц нет — берём stage и помечаем ab_source='stage',
# чтобы на дашборде было видно, что это тестовые аккаунты QA, а не живые юзеры.
# Как только таблицы выкатят на прод, источник переключится сам.
AB_QUERIES = {
    "ab_assignments": """
        SELECT experiment_key, variant_key,
               coalesce(signup_geo_group, '?') AS geo_group,
               coalesce(signup_country_code, '?') AS country,
               count(DISTINCT user_id) AS users
        FROM analytics.fact_experiment_assignments
        GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 5 DESC""",
    "ab_assignments_daily": """
        SELECT experiment_key, variant_key, assigned_at::date::text AS d,
               count(DISTINCT user_id) AS users
        FROM analytics.fact_experiment_assignments
        GROUP BY 1, 2, 3 ORDER BY 3, 1, 2""",
    # Один checkout несёт атрибуцию сразу двух экспериментов (цены и trial) —
    # разворачиваем в строку на (эксперимент, вариант).
    "ab_checkouts": """
        SELECT experiment_key, variant_key, count(*) AS checkouts, count(DISTINCT user_id) AS users,
               count(*) FILTER (WHERE flow = 'trial') AS trial_checkouts
        FROM (
            SELECT metadata->>'pricing_experiment_key' AS experiment_key,
                   metadata->>'pricing_experiment_variant' AS variant_key, user_id, flow
            FROM analytics.fact_billing_checkout_started
            UNION ALL
            SELECT metadata->>'trial_price_experiment_key',
                   metadata->>'trial_price_experiment_variant', user_id, flow
            FROM analytics.fact_billing_checkout_started
        ) c
        WHERE experiment_key IS NOT NULL
        GROUP BY 1, 2 ORDER BY 1, 2""",
    "ab_sales": """
        SELECT e.experiment_key, e.variant_key, s.status,
               count(DISTINCT e.invoice_id) AS invoices, count(DISTINCT e.user_id) AS users,
               round(coalesce(sum(s.amount_paid), 0), 2) AS revenue,
               round(coalesce(sum(s.net_revenue), 0), 2) AS net_revenue
        FROM analytics.fact_sale_experiments e
        JOIN analytics.fact_sales s ON s.invoice_id = e.invoice_id
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3""",
    # Фактические цены, с которыми юзеры реально пришли в checkout, по тирам —
    # чтобы дашборд сам сверял их с ТЗ (годовые PPP-цены были урgent-дефектом).
    "ab_checkout_prices": """
        SELECT coalesce(metadata->>'billing_pricing_tier', '?') AS tier, plan_code, period,
               amount_cents, count(*) AS checkouts
        FROM analytics.fact_billing_checkout_started
        GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4""",
    # Чистое сравнение: когорта «test» = юзеры, получившие вариант с момента, как
    # у standard появился ненулевой вес (первое назначение standard). Всё, что
    # было раньше — «rollout»: там все получали изменение, сравнивать не с чем.
    # Итоги по уникальным юзерам: один человек сидит сразу в нескольких
    # экспериментах, поэтому суммировать по экспериментам нельзя.
    "ab_totals": """
        WITH a AS (
            SELECT user_id, min(assigned_at) AS first_at
            FROM analytics.fact_experiment_assignments GROUP BY 1
        )
        SELECT count(*) AS users,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.fact_billing_checkout_started k
                   WHERE k.user_id = a.user_id
                     AND k.occurred_at >= a.first_at - interval '5 minutes')) AS checkout_users,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.fact_sales s
                   WHERE s.user_id = a.user_id AND s.status = 'success'
                     AND s.amount_paid >= 5 AND s.paid_at >= a.first_at)) AS paid_users
        FROM a""",
    "ab_cohorts": """
        WITH cut AS (
            SELECT experiment_key, min(assigned_at) AS cutoff
            FROM analytics.fact_experiment_assignments
            WHERE variant_key IN ('standard', 'free', 'control') GROUP BY 1
        ), a AS (
            SELECT DISTINCT ON (f.user_id, f.experiment_key)
                   f.user_id, f.experiment_key, f.variant_key, f.assigned_at,
                   CASE WHEN c.cutoff IS NOT NULL AND f.assigned_at >= c.cutoff
                        THEN 'test' ELSE 'rollout' END AS cohort,
                   c.cutoff
            FROM analytics.fact_experiment_assignments f
            LEFT JOIN cut c USING (experiment_key)
            ORDER BY f.user_id, f.experiment_key, f.assigned_at
        )
        SELECT a.experiment_key, a.variant_key, a.cohort,
               min(a.cutoff)::text AS cutoff,
               count(*) AS assigned,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.fact_billing_checkout_started k
                   WHERE k.user_id = a.user_id
                     AND k.occurred_at >= a.assigned_at - interval '5 minutes')) AS checkout_users,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM analytics.fact_sales s
                   WHERE s.user_id = a.user_id AND s.status = 'success'
                     AND s.amount_paid >= 5 AND s.paid_at >= a.assigned_at)) AS paid_users,
               round(coalesce(sum((
                   SELECT sum(s.amount_paid) FROM analytics.fact_sales s
                   WHERE s.user_id = a.user_id AND s.status = 'success'
                     AND s.paid_at >= a.assigned_at)), 0), 2) AS revenue
        FROM a GROUP BY 1, 2, 3 ORDER BY 1, 3, 2""",
    # Тариф × гео: сколько юзеров дошло до checkout и сколько оплатило, по тиру цены,
    # плану, периоду и стране регистрации (страна — из назначения в эксперимент).
    "ab_tariff_geo": """
        WITH uc AS (
            SELECT user_id, max(signup_country_code) AS country
            FROM analytics.fact_experiment_assignments
            WHERE experiment_key IN ('ppp_pricing_geo_v1', 'trial_price_geo_v1') GROUP BY 1
        )
        SELECT kind, tier, plan, period, country, count(DISTINCT user_id) AS users, count(*) AS n
        FROM (
            SELECT 'checkout' AS kind,
                   coalesce(c.metadata->>'billing_pricing_tier', '?') AS tier,
                   c.plan_code AS plan,
                   CASE WHEN c.period IN ('monthly','month') THEN 'month'
                        WHEN c.period IN ('yearly','year','annual') THEN 'year' ELSE c.period END AS period,
                   coalesce(uc.country, '?') AS country, c.user_id
            FROM analytics.fact_billing_checkout_started c
            LEFT JOIN uc ON uc.user_id = c.user_id
            UNION ALL
            SELECT 'paid', coalesce(s.billing_pricing_tier, '?'), s.plan,
                   CASE WHEN s.period IN ('monthly','month') THEN 'month'
                        WHEN s.period IN ('yearly','year','annual') THEN 'year' ELSE s.period END,
                   coalesce(uc.country, '?'), s.user_id
            FROM analytics.fact_sales s
            JOIN uc ON uc.user_id = s.user_id
            WHERE s.status = 'success' AND s.amount_paid >= 5
        ) t
        GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5""",
    "ab_sales_by_tier": """
        SELECT coalesce(billing_pricing_type, '?') AS pricing_type,
               coalesce(billing_pricing_tier, '?') AS tier, status,
               count(*) AS invoices, round(coalesce(sum(amount_paid), 0), 2) AS revenue
        FROM analytics.fact_sales
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3""",
}


def _mb_rows(db, sql):
    d = request("POST", "/api/dataset", {"database": db, "type": "native", "native": {"query": sql}})
    if d.get("error"):
        raise RuntimeError(str(d["error"])[:200])
    cols = [c["name"] for c in d["data"]["cols"]]
    return [dict(zip(cols, r)) for r in d["data"]["rows"]]


def fetch_ab():
    source = None
    for db, label in ((3, "prod"), (2, "stage")):
        try:
            _mb_rows(db, "SELECT 1 FROM analytics.fact_experiment_assignments LIMIT 1")
            source = (db, label)
            break
        except Exception:
            continue
    out = {"ab_source": source[1] if source else None}
    for k, sql in AB_QUERIES.items():
        try:
            out[k] = _mb_rows(source[0], sql) if source else []
        except Exception as e:
            print(f"{k}: ERROR {e}")
            out[k] = []
    return out


def fetch_trial_length():
    """Trial 30 -> 7 дней: PostHog trial_checkout_started несёт trial_days,
    trial_started — checkout_session_id, по нему подцепляем длину триала.
    Конверсию в оплату считаем только по «созревшим» триалам (триал уже
    закончился минимум 2 дня назад) — иначе свежие 7-дневные занижают долю.
    Оплата = успешный инвойс по этой подписке на сумму >= $5 (минус $1-активация)."""
    import posthog
    from datetime import timezone

    checkouts = posthog.raw_events("trial_checkout_started", limit=500)
    started = posthog.raw_events("trial_started", limit=500)
    days_by_cs = {}
    co_rows = []
    for e in checkouts:
        p = e.get("properties") or {}
        days_by_cs[p.get("checkout_session_id")] = p.get("trial_days")
        co_rows.append({"d": e["timestamp"][:10], "trial_days": p.get("trial_days"), "user_id": p.get("user_id")})

    sales = _mb_rows(3, "SELECT subscription_id, paid_at::text AS paid_at, amount_paid FROM analytics.fact_sales WHERE status = 'success'")
    paid_subs = {}
    for r in sales:
        if r["subscription_id"] is not None and (r["amount_paid"] or 0) >= 5:
            paid_subs.setdefault(r["subscription_id"], r["paid_at"])

    now = datetime.now(timezone.utc)
    st_rows = []
    for e in started:
        p = e.get("properties") or {}
        ended = p.get("trial_ended_at")
        matured = False
        if ended:
            ended_dt = datetime.fromisoformat(ended.replace("Z", "+00:00"))
            matured = ended_dt + timedelta(days=2) <= now
        st_rows.append({
            "d": e["timestamp"][:10], "trial_days": days_by_cs.get(p.get("checkout_session_id")),
            "matured": matured, "paid": p.get("subscription_id") in paid_subs,
        })

    by_len = {}
    for r in co_rows:
        o = by_len.setdefault(r["trial_days"], {"trial_days": r["trial_days"], "checkouts": 0, "users": set(), "activated": 0,
                                                 "matured": 0, "paid": 0, "first": r["d"], "last": r["d"]})
        o["checkouts"] += 1
        o["users"].add(r["user_id"])
        o["first"] = min(o["first"], r["d"])
        o["last"] = max(o["last"], r["d"])
    for r in st_rows:
        o = by_len.get(r["trial_days"])
        if not o:
            continue
        o["activated"] += 1
        if r["matured"]:
            o["matured"] += 1
            o["paid"] += 1 if r["paid"] else 0
    trial_by_length = sorted(
        [{**o, "users": len(o["users"])} for o in by_len.values() if o["trial_days"] is not None],
        key=lambda r: -r["trial_days"])

    weekly = {}
    for r in co_rows:
        d = datetime.strptime(r["d"], "%Y-%m-%d").date()
        w = (d - timedelta(days=d.weekday())).isoformat()
        o = weekly.setdefault((w, r["trial_days"]), {"w": w, "trial_days": r["trial_days"], "checkouts": 0, "activated": 0})
        o["checkouts"] += 1
    for r in st_rows:
        d = datetime.strptime(r["d"], "%Y-%m-%d").date()
        w = (d - timedelta(days=d.weekday())).isoformat()
        o = weekly.setdefault((w, r["trial_days"]), {"w": w, "trial_days": r["trial_days"], "checkouts": 0, "activated": 0})
        o["activated"] += 1
    trial_weekly = sorted(weekly.values(), key=lambda r: (r["w"], str(r["trial_days"])))
    return {"trial_by_length": trial_by_length, "trial_weekly": trial_weekly}


def main():
    out = {}
    for name, sql in QUERIES.items():
        d = request("POST", "/api/dataset", {
            "database": 3, "type": "native", "native": {"query": sql},
        })
        if d.get("error"):
            print(f"{name}: ERROR {d['error']}")
            # Не теряем ключ: без него фронтенд падает. Берём прошлую выгрузку.
            _prev = Path(__file__).with_name("dashboard_data.json")
            if _prev.exists():
                _old = json.loads(_prev.read_text()).get(name)
                if _old is not None:
                    out[name] = _old
                    print(f"{name}: оставил предыдущее значение ({len(_old)} строк)")
            continue
        cols = [c["name"] for c in d["data"]["cols"]]
        out[name] = [dict(zip(cols, r)) for r in d["data"]["rows"]]
        print(f"{name}: {len(out[name])} rows")

    data_path = Path(__file__).with_name("dashboard_data.json")
    try:
        ga4_out = fetch_ga4()
        out.update(ga4_out)
        for name, rows in ga4_out.items():
            print(f"{name}: {len(rows)} rows")
    except Exception as e:
        print(f"GA4: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in ("ga4_sessions_weekly", "ga4_sessions_monthly",
                      "ga4_app_sessions_weekly", "ga4_app_sessions_monthly",
                      "ga4_channels", "ga4_top_pages", "ga4_utm_campaigns", "google_ads_daily"):
                out[k] = prev.get(k, [])

    try:
        terminal_out = fetch_terminal()
        out.update(terminal_out)
        for name, rows in terminal_out.items():
            print(f"{name}: {len(rows)} rows")
    except Exception as e:
        print(f"Terminal PostHog: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in ("terminal_summary", "terminal_daily", "terminal_funnel", "terminal_events", "terminal_countries",
                      "terminal_devices", "terminal_utm", "terminal_errors", "terminal_connect_methods", "terminal_orders"):
                out[k] = prev.get(k, [])

    try:
        mb_out = fetch_terminal_mb()
        out.update(mb_out)
        for name, rows in mb_out.items():
            print(f"{name}: {len(rows)} rows")
    except Exception as e:
        print(f"Terminal Metabase: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in TERMINAL_MB_KEYS:
                out[k] = prev.get(k, [])

    try:
        meta_out = fetch_meta()
        out.update(meta_out)
        for name, rows in meta_out.items():
            print(f"{name}: {len(rows)} rows")
    except Exception as e:
        print(f"Meta Ads: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in ("meta_spend_weekly", "meta_spend_monthly", "meta_creatives", "meta_creative_thumbnails",
                      "meta_geo", "meta_placement", "meta_demographics"):
                out[k] = prev.get(k, [])

    try:
        posthog_out = fetch_posthog()
        out.update(posthog_out)
        for name, rows in posthog_out.items():
            print(f"{name}: {len(rows)} rows")
    except Exception as e:
        print(f"PostHog: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in ("posthog_funnel", "posthog_events", "posthog_activity", "posthog_trial_by_plan", "posthog_onboarding_props", "posthog_banners", "posthog_banner_daily"):
                out[k] = prev.get(k, [])

    try:
        out.update(fetch_clarity())
        print("clarity: ok")
    except Exception as e:
        print(f"Clarity: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            out["clarity"] = prev.get("clarity")
            out["clarity_history"] = prev.get("clarity_history", [])
            out["clarity_pages"] = prev.get("clarity_pages", [])

    try:
        out.update(fetch_ab())
        print(f"ab: source={out.get('ab_source')}")
    except Exception as e:
        print(f"AB: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in ("ab_source", *AB_QUERIES):
                if k in prev:
                    out[k] = prev[k]

    try:
        out.update(fetch_trial_length())
        print("trial_by_length:", len(out["trial_by_length"]), "rows")
    except Exception as e:
        print(f"Trial length: ERROR {e}")
        if data_path.exists():
            prev = json.loads(data_path.read_text())
            for k in ("trial_by_length", "trial_weekly"):
                if k in prev:
                    out[k] = prev[k]

    data_path.write_text(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
