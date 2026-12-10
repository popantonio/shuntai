FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c

WORKDIR /opt/shunt
COPY LICENSE cli/package.json cli/shunt.js cli/config.js cli/credentials.js cli/json.js cli/policy.js cli/routes.js cli/proxy.js ./
USER node
EXPOSE 8787
ENTRYPOINT ["node", "/opt/shunt/shunt.js", "--bind", "0.0.0.0"]
