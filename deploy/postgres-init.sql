\set ON_ERROR_STOP on
\getenv migration_password CHEMODRUG_MIGRATION_PASSWORD
\getenv app_password CHEMODRUG_APP_PASSWORD

CREATE ROLE chemodrug_migrate LOGIN PASSWORD :'migration_password';
CREATE ROLE chemodrug_app LOGIN PASSWORD :'app_password';

REVOKE CONNECT, TEMPORARY ON DATABASE chemodrug FROM PUBLIC;
GRANT CONNECT ON DATABASE chemodrug TO chemodrug_migrate, chemodrug_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO chemodrug_migrate;
GRANT USAGE ON SCHEMA public TO chemodrug_app;

ALTER DEFAULT PRIVILEGES FOR ROLE chemodrug_migrate IN SCHEMA public
 GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO chemodrug_app;
ALTER DEFAULT PRIVILEGES FOR ROLE chemodrug_migrate IN SCHEMA public
 GRANT USAGE, SELECT ON SEQUENCES TO chemodrug_app;
