"""Exact native pages compiled from paid candidate, real central reducer fixture, no network/production."""
from pathlib import Path
import subprocess, re, json, os
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
server=subprocess.Popen(['node',str(ROOT/'qa/demo-recipe-family/fixture-server.cjs')],cwd=ROOT,stdout=subprocess.PIPE,text=True)
base=server.stdout.readline().strip()
assert base.startswith('http://127.0.0.1:'),base
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
  ctx=browser.new_context(viewport={'width':1366,'height':800})
  blocked=[];errors=[]
  def guard(route):
   if route.request.url.startswith(base) or route.request.url.startswith('data:'): route.continue_()
   else: blocked.append(route.request.url);route.abort()
  ctx.route('**/*',guard)
  page=ctx.new_page();page.on('pageerror',lambda e: errors.append(str(e)))
  def go(route): page.goto(base+route)
  def panel(): return page.locator('[data-paid-workspace=true]')
  def card(name): return panel().locator('.paid-record-card').filter(has_text=name)
  def post(operation): return page.request.post(base+'/qa/api',data={'operation':operation}).json()
  go('/demo/modules/opskrifter/')
  card('Tomatsuppe').get_by_role('heading',name='Tomatsuppe').wait_for()
  assert page.locator('html').get_attribute('data-paid-consumer')=='opskrifter'
  assert page.locator('html').get_attribute('class')=='paid-connected demo-recipe-native'
  card('Tomatsuppe').get_by_role('button',name='Se kostpris').click()
  panel().get_by_text('Kostpris 141,20 kr.',exact=True).wait_for()
  assert panel().get_by_text('Fiktiv vægtet lagerpris',exact=False).count()==1
  assert post('qa-receive')['ok']
  panel().get_by_role('button',name='Tilbage',exact=True).click()
  card('Tomatsuppe').get_by_role('button',name='Se kostpris').click()
  panel().get_by_text('Kostpris 145,98 kr.',exact=True).wait_for()
  panel().get_by_role('button',name='Tilbage',exact=True).click()
  card('Tomatsuppe').get_by_role('button',name='Se fiktiv allergengennemgang').click()
  panel().get_by_label('Jeg har gennemgået de fiktive specifikationer').check()
  panel().get_by_role('button',name='Bekræft fiktiv gennemgang').click()
  card('Tomatsuppe').get_by_text('Fiktiv allergengennemgang udført').wait_for()
  panel().get_by_role('button',name='Fiktive leverandørspecifikationer').click()
  panel().get_by_label('Fiktiv råvare').select_option(label='Fløde')
  panel().get_by_label('soja',exact=True).check()
  panel().get_by_role('button',name='Gem fiktiv specifikation').click()
  card('Tomatsuppe').get_by_text('Allergener: gennemgang nødvendig').wait_for()
  card('Tomatsuppe').get_by_role('button',name='Se fiktiv allergengennemgang').click()
  panel().get_by_text('Fiktive angivne allergener: mælk, soja',exact=True).wait_for()
  panel().get_by_label('Jeg har gennemgået de fiktive specifikationer').check()
  panel().get_by_role('button',name='Bekræft fiktiv gennemgang').click()
  card('Tomatsuppe').get_by_text('Fiktiv allergengennemgang udført').wait_for()
  card('Tomatsuppe').get_by_role('button',name='Dupliker').click()
  panel().get_by_label('Navn',exact=True).fill('Demo anden suppe')
  panel().get_by_role('button',name='Gem opskrift').click()
  card('Demo anden suppe').get_by_text('Allergener: gennemgang nødvendig').wait_for()
  go('/demo/modules/menu/')
  panel().get_by_role('button',name='Opret menuplan',exact=True).click()
  panel().get_by_label('Menunavn').fill('Demo menu med to retter')
  panel().get_by_label('Opskrift',exact=True).select_option(label='Tomatsuppe')
  panel().get_by_label('Portioner',exact=True).fill('10')
  panel().get_by_role('button',name='+ Tilføj ret').click()
  panel().get_by_label('Opskrift',exact=True).nth(1).select_option(label='Demo anden suppe')
  panel().get_by_label('Portioner',exact=True).nth(1).fill('5')
  panel().get_by_role('button',name='Gem menuplan').click()
  card('Demo menu med to retter').get_by_text('2 retter',exact=True).wait_for()
  card('Demo menu med to retter').get_by_role('button',name='Se kostpris').click()
  panel().get_by_text('Fiktiv vægtet lagerpris',exact=False).wait_for()
  assert panel().locator('.paid-quote-line').count()==8
  go('/demo/modules/kalkulation/')
  panel().get_by_role('button',name='Opret egen kalkulation').click()
  panel().get_by_label('Planens navn').fill('Fiktiv egen kalkulation')
  panel().get_by_label('Råvare',exact=True).fill('Råvare 1')
  panel().get_by_label('Mængde',exact=True).fill('500')
  panel().get_by_label('Manuel pris DKK pr. kg/l/stk ekskl. moms').fill('30')
  panel().get_by_label('Manuel prisreference (bilag/dato)').fill('Fiktiv pris')
  panel().get_by_role('button',name='Gem egen plan').click()
  panel().get_by_role('button',name='Beregn egen plan').click()
  panel().get_by_text('Egen kostpris 15,00 kr.',exact=True).wait_for()
  page.reload();panel().get_by_role('heading',name='Fiktiv egen kalkulation').wait_for()
  page.set_viewport_size({'width':390,'height':844})
  assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth+2'), page.evaluate('document.documentElement.scrollWidth')
  assert page.evaluate('localStorage.getItem("madkontrollen_drift_data_v1")') is None
  page.evaluate('window.dispatchEvent(new Event("qa-invalid"))')
  page.get_by_text('Demoen er ikke tilgængelig:',exact=False).wait_for()
  assert panel().count()==0
  assert post('qa-expire')['ok']
  go('/demo/modules/opskrifter/');page.get_by_text('Demoen er ikke tilgængelig:',exact=False).wait_for();assert panel().count()==0
  assert errors==[],errors
  assert blocked==[],blocked
  print('PASS exact original native browser: pricing changes from shared inventory receipt; fiktiv allergen re-review; new recipe; multi-dish menu; standalone calculation; reload/mobile; no localStorage; scope invalidation and expiry; zero external requests/errors')
  browser.close()
finally:
 server.terminate();server.wait(timeout=10)
