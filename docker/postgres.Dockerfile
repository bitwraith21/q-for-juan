FROM postgres:16-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends pgbackrest python3 \
    && rm -rf /var/lib/apt/lists/*
COPY docker/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf
COPY docker/recovery-agent.py docker/restore-test.sh docker/database.sh /opt/queue/
RUN sed -i 's/\r$//' /opt/queue/* /etc/pgbackrest/pgbackrest.conf && chmod +x /opt/queue/*.sh
ENTRYPOINT ["/opt/queue/database.sh"]
