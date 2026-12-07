FROM alpine:3.21

RUN apk add --no-cache pgbouncer su-exec \
    && addgroup -S pgbouncer 2>/dev/null || true \
    && adduser -S -G pgbouncer -H -D pgbouncer 2>/dev/null || true

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh \
    && mkdir -p /etc/pgbouncer /var/log/pgbouncer /var/run/pgbouncer \
    && chown -R pgbouncer:pgbouncer /etc/pgbouncer /var/log/pgbouncer /var/run/pgbouncer

EXPOSE 6432
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
