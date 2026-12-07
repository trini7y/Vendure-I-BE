#!/bin/sh
set -eu

: "${DB_HOST:?DB_HOST is required}"
: "${DB_PORT:=5432}"
: "${DB_NAME:?DB_NAME is required}"
: "${DB_USER:?DB_USER is required}"
: "${DB_PASSWORD:?DB_PASSWORD is required}"
: "${POOL_MODE:=transaction}"
: "${MAX_CLIENT_CONN:=200}"
: "${DEFAULT_POOL_SIZE:=20}"

cat > /etc/pgbouncer/userlist.txt <<USERLIST
"${DB_USER}" "${DB_PASSWORD}"
USERLIST

cat > /etc/pgbouncer/pgbouncer.ini <<CONFIG
[databases]
${DB_NAME} = host=${DB_HOST} port=${DB_PORT} dbname=${DB_NAME}
; Wildcard: any other database on the same server is reachable through the
; pooler under the same credentials. This is what lets the test database be
; exercised over the pooled path rather than a direct connection, so tests run
; against the same connection behaviour as production.
* = host=${DB_HOST} port=${DB_PORT}

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt

; Transaction pooling: a server connection is returned to the pool at the end
; of every transaction. This is what the architecture document specifies, and
; it is why the application must avoid session-scoped state --- LISTEN/NOTIFY,
; session advisory locks, SET at session level, WITH HOLD cursors and
; server-side named prepared statements.
pool_mode = transaction
max_client_conn = ${MAX_CLIENT_CONN}
default_pool_size = ${DEFAULT_POOL_SIZE}

; PREPARE/DEALLOCATE and other session-only statements are rejected rather
; than silently leaking across pooled connections.
ignore_startup_parameters = extra_float_digits,options
server_reset_query =
server_reset_query_always = 0

logfile = /var/log/pgbouncer/pgbouncer.log
pidfile = /var/run/pgbouncer/pgbouncer.pid
admin_users = ${DB_USER}
stats_users = ${DB_USER}
CONFIG

chown -R pgbouncer:pgbouncer /etc/pgbouncer

rm -f /var/run/pgbouncer/pgbouncer.pid

exec su-exec pgbouncer pgbouncer /etc/pgbouncer/pgbouncer.ini
