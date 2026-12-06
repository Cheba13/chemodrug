CREATE TABLE IF NOT EXISTS service_orders (
 id uuid PRIMARY KEY,
 user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 idempotency_key uuid NOT NULL,
 status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','arrived','carrying','completed','cancelled')),
 station text NOT NULL,
 train text NOT NULL,
 car integer NOT NULL CHECK(car BETWEEN 1 AND 99),
 seat integer CHECK(seat BETWEEN 1 AND 999),
 departure timestamptz NOT NULL,
 direction text NOT NULL CHECK(direction IN ('out','in')),
 bags integer NOT NULL CHECK(bags BETWEEN 1 AND 6),
 size text NOT NULL CHECK(size IN ('small','medium','large')),
 price integer NOT NULL CHECK(price > 0),
 note text NOT NULL DEFAULT '',
 contact text NOT NULL,
 meeting_point text NOT NULL DEFAULT 'entrance',
 destination_point text NOT NULL DEFAULT 'car',
 meeting_details text NOT NULL DEFAULT '',
 porter text,
 rating integer CHECK(rating BETWEEN 1 AND 5),
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS orders_owner_idx ON service_orders(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_idx ON service_orders(status,created_at DESC);
CREATE TABLE IF NOT EXISTS order_events (
 id uuid PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
 actor_id text REFERENCES "user"(id) ON DELETE SET NULL,
 status text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS app_rate_limits (
 key text PRIMARY KEY,
 hits integer NOT NULL,
 expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS support_messages (
 id uuid PRIMARY KEY,
 user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 author_role text NOT NULL CHECK(author_role IN ('customer','admin')),
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_owner_idx ON support_messages(user_id,created_at);

ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS meeting_point text NOT NULL DEFAULT 'entrance';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS destination_point text NOT NULL DEFAULT 'car';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS meeting_details text NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS porter_id text REFERENCES "user"(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS service_porters (
 user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS terms_version text;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
-- Этап 0 оплаты: деньги идут напрямую носильщику-самозанятому по СБП.
-- Сервис хранит только ссылку исполнителя и отметку о зачислении, чужих денег не держит.
ALTER TABLE service_porters ADD COLUMN IF NOT EXISTS payment_link text NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS payment_link text NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS paid_at timestamptz;

-- Этап 1 оплаты: касса остаётся у исполнителя, сервис хранит её идентификатор
-- и зашифрованный секретный ключ, чтобы создать платёж и проверить уведомление.
ALTER TABLE service_porters ADD COLUMN IF NOT EXISTS payment_provider text NOT NULL DEFAULT '';
ALTER TABLE service_porters ADD COLUMN IF NOT EXISTS payment_shop_id text NOT NULL DEFAULT '';
ALTER TABLE service_porters ADD COLUMN IF NOT EXISTS payment_secret text NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS payment_id text NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'manual';
CREATE UNIQUE INDEX IF NOT EXISTS orders_payment_id_idx ON service_orders(payment_id) WHERE payment_id <> '';

-- Этап 1, второй провайдер: Robokassa опознаёт платёж по целому номеру счёта,
-- поэтому у заказа появляется свой номер из общей последовательности.
CREATE SEQUENCE IF NOT EXISTS service_payment_invoice AS bigint START 1001;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS payment_invoice bigint;
CREATE UNIQUE INDEX IF NOT EXISTS orders_payment_invoice_idx ON service_orders(payment_invoice) WHERE payment_invoice IS NOT NULL;

-- Цена считается по фактическому составу багажа: счётчики по типам мест и признак
-- тяжёлого места. Колонки bags и size остаются производными — их читают кабинет и админка.
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS items jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS heavy boolean NOT NULL DEFAULT false;
ALTER TABLE service_orders DROP CONSTRAINT IF EXISTS service_orders_bags_check;
ALTER TABLE service_orders DROP CONSTRAINT IF EXISTS orders_bags_range;
ALTER TABLE service_orders ADD CONSTRAINT orders_bags_range CHECK (bags BETWEEN 1 AND 8);

-- Заказ «на месте»: носильщик оформляет багаж клиенту без аккаунта в приложении,
-- поэтому владельца и время отправления у такого заказа нет.
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS walk_in boolean NOT NULL DEFAULT false;
ALTER TABLE service_orders ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE service_orders ALTER COLUMN departure DROP NOT NULL;
ALTER TABLE service_orders ALTER COLUMN contact SET DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS orders_walk_in_key_idx ON service_orders(porter_id,idempotency_key) WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS service_orders_porter_idx ON service_orders(porter_id,created_at DESC) WHERE porter_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS order_events_created_idx ON order_events(created_at DESC);

CREATE TABLE IF NOT EXISTS service_control (id text PRIMARY KEY, state jsonb NOT NULL);
