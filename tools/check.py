import asyncio, sys, json
from playwright.async_api import async_playwright
URL = sys.argv[1]; OUT = sys.argv[2]; SCRIPT = sys.argv[3] if len(sys.argv) > 3 else '[]'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--disable-background-networking'])
        pg = await b.new_page(viewport={'width': 1280, 'height': 720})
        logs = []
        pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
        pg.on('pageerror', lambda e: logs.append(f'PAGEERROR: {e} {e.stack[:600] if hasattr(e,"stack") and e.stack else ""}'))
        await pg.goto(URL)
        try:
            await pg.wait_for_function('window.game || document.getElementById("status").classList.contains("err")', timeout=120000)
        except Exception as e: logs.append('TIMEOUT '+str(e))
        print('status:', await pg.inner_text('#status'))
        for i, step in enumerate(json.loads(SCRIPT)):
            if step.get('js'):
                try:
                    r = await pg.evaluate(step['js'])
                    if r is not None: print('js:', r)
                except Exception as e: print('JSERR', str(e)[:300])
            if step.get('shot'):
                await pg.screenshot(path=f"{OUT}_{step['shot']}.png", timeout=240000)
        for l in logs[:40]: print(l)
        await b.close()
asyncio.run(main())
