import os
import sys
from pathlib import Path

import uvicorn

from .api import create_app, open_index

os.umask(0o077)
custom = os.getenv("NEO_VAULT")
root = Path(custom or Path.home() / "Neo").absolute()
legacy = root if custom else Path.home() / ".neo"
port = int(os.getenv("PORT") or 4317)
if "--rebuild" in sys.argv:
    index = open_index(root, legacy)
    print(index.status)
    index.db.close()
else:

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            if self.started:
                print(f"Neo at http://127.0.0.1:{port}", flush=True)

    Server(
        uvicorn.Config(
            create_app(root, legacy, port),
            host="127.0.0.1",
            port=port,
            proxy_headers=False,
            access_log=False,
            log_level="warning",
        )
    ).run()
