# EV Spot agent service. Build from this folder on its own:  docker build -t evspot-agent agent-service
#
# Configuration comes from the environment (see .env.example). In production MONGODB_URI, the *_SERVICE_URL addresses,
# AGENT_SERVICE_KEY and OLLAMA_URL are required and must name other containers or hosts: inside this container, localhost is the container itself.

FROM python:3.12-slim
ENV NODE_ENV=production PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY src ./src
RUN useradd --system --uid 10001 agent
USER agent
EXPOSE 4002
# Liveness only. Readiness (MongoDB, EV Spot server, Ollama) is GET /ready, for the orchestrator's readiness probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT', '4002'), timeout=4)"
CMD ["python", "-m", "src.server"]
