"""Optional UI smoke test. Run npm run build in frontend, then run this script
with Python Playwright and its Chromium (or set CHROMIUM_EXECUTABLE).
No live accounts or AI provider: only the app's local HTTP test doubles are used.
"""
import os,threading,functools
from pathlib import Path
from tempfile import TemporaryDirectory
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
base=Path(__file__).resolve().parents[2]
tmp=TemporaryDirectory()
shots=Path(os.environ.get('STUDIO_SCREENSHOTS',tmp.name))
shots.mkdir(exist_ok=True,parents=True)
class Handler(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=base/'frontend'/'dist'))
threading.Thread(target=server.serve_forever,daemon=True).start()
url='http://127.0.0.1:'+str(server.server_port)
me=dict(role='tutor',name='Преподаватель',id=99,email='qa@example.test',settings={'onb':'done'})
teacher=dict(classes=[dict(id=4,name='Профиль · группа 11А',student_ids=[1,2],code='TEST')],assignments=[],reviews=[],tasks=[],students=[],errors=[])
bank=[dict(ref='f'+str(n)+'x'+str(i),n=n,topic='Числа и их свойства' if n==19 else 'Планиметрия',q='На доске написано несколько различных натуральных чисел. Найдите сумму квадратов. Условие '+str(i),src='Банк ФИПИ') for n in range(1,20) for i in range(10)]
rows=[dict(student_id=i,name=['Анна Петрова','Илья Серов'][i-1],refs=['f1x1'],reason='В проверенной работе недобран балл по заданию №1.',n=1,source='history',diagnostic_date=None,evidence=dict(diagnostics=1,graded_homework=1,weak_numbers=[1,19])) for i in [1,2]]
calls=[]
def stub(route):
    req=route.request; path=req.url.split('/api/')[-1]; calls.append((path,req.method))
    if path=='me': result=me
    elif path=='teacher/overview': result=teacher
    elif path.endswith('preview'):result=dict(rows=rows,bank=bank,other_exam=0,ai_available=True,class_name=teacher['classes'][0]['name'])
    elif '/recommend/' in path:
        old=rows[int(path.rsplit('/',1)[1])-1]
        result=dict(row={**old,'refs':['f19x3','f1x2'],'source':'ai','reason':'Рекомендации по проверенным работам.'},notice='Предложение подготовлено.')
    elif path.endswith('/issue'):
        b=req.post_data_json;assert b['rows']==[{'student_id':1,'refs':['f19x3','f1x2']},{'student_id':2,'refs':['f19x0']}],b
        result=dict(id=9,students=2)
    elif path.endswith('/results'):result=dict(items=[])
    else:result={}
    route.fulfill(json=result)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage'])
    for width in [1380,390]:
        c=browser.new_context(viewport={'width':width,'height':905},service_workers='block',reduced_motion='reduce')
        page=c.new_page();errs=[]; page.on('pageerror',lambda e:errs.append(str(e)))
        page.route('**/api/**',stub);page.route('https://fonts.**/*',lambda r:r.abort())
        page.add_init_script("localStorage.setItem('token','fixture');localStorage.setItem('theme','light')")
        page.goto(url+'/#teacher',wait_until='domcontentloaded')
        page.get_by_role('button',name='Раздать каждому своё').click(timeout=15000)
        page.get_by_role('heading',name='Анна Петрова').wait_for()
        assert page.url.endswith('#personal-work/4')
        assert page.locator('select').count()==0
        assert page.locator('.mascot-fab').count()==0
        page.screenshot(path=shots/('studio-'+str(width)+'.png'))
        page.get_by_role('button',name='Подбор ИИ для группы').click()
        page.get_by_role('button',name='Запустить').click()
        page.get_by_text('Обработано: 2/2').wait_for()
        assert page.locator('.studio-learner .studio-problem-meta code').all_text_contents()==['f1x1']
        page.get_by_role('button',name='Применить к подборке').click()
        assert page.locator('.studio-learner .studio-problem-meta code').all_text_contents()==['f19x3','f1x2']
        page.get_by_role('button',name='Илья Серов',exact=False).click()
        page.get_by_role('button',name='Заменить').first.click()
        for n in range(1,20):
            page.get_by_role('button',name=f'Номер {n}',exact=True).click()
            assert page.locator('.studio-catalog article').count()==8
            assert set(page.locator('.studio-catalog article .studio-problem-meta > b').all_text_contents())=={f'№ {n}'}
        page.get_by_role('searchbox').fill('доске')
        assert page.locator('.studio-catalog article').count()==8
        page.get_by_text('Условие целиком').first.click()
        assert page.locator('.studio-condition[open] .studio-full').first.is_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        page.screenshot(path=shots/('bank-'+str(width)+'.png'))
        page.get_by_role('button',name='Выбрать',exact=True).first.click()
        page.get_by_role('button',name='Проверить и выдать').click()
        assert not any(p.endswith('/issue') for p,m in calls)
        page.get_by_role('button',name='Подтвердить выдачу').click()
        page.get_by_text('Задания получили: 2.',exact=False).wait_for()
        assert sum(p.endswith('/issue') for p,m in calls)==1 and not errs, errs
        calls.clear();c.close()
    browser.close();server.shutdown()
print('PASS: desktop/mobile teacher entry, bulk AI proposals not auto-applied, all 19 task filters, manual card selection, full condition, confirmed-only issue, results, no JS errors/overflow.')
