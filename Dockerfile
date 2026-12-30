FROM python:3.12-slim
WORKDIR /app
COPY cerebrum/ cerebrum/
COPY static/ static/
COPY tools/ tools/
ENV CEREBRUM_BIND=0.0.0.0 CEREBRUM_CONTAINER=1 CEREBRUM_CONFIG=/config/cerebrum.json PYTHONUNBUFFERED=1
EXPOSE 8790
USER 1000:1000
CMD ["python3", "cerebrum/server.py"]
