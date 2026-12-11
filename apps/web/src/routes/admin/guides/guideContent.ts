export const model = [
  ['Kvíz', 'Knihovna otázek, kol a médií. V editoru upravujete obsah pro další použití.'],
  ['Akce', 'Konkrétní večer s termínem, místem, týmy a body. Odtud spouštíte moderování.'],
  ['Připravená verze', 'Zamčená kopie kvízu pro danou akci. Určuje, co uvidí sál, co vytisknete a která kola bodujete.'],
] as const;

export const states = [
  ['Koncept / Naplánováno', 'Nová akce má stav Naplánováno. Můžete upravit údaje, otevřít registrace a přidávat týmy.'],
  ['Připraveno', 'Tlačítkem Připravit ke hraní zamknete verzi pro tisk, rozhodčí, body, zálohu a moderování.'],
  ['Probíhá / Uzavírání', 'U připravené akce lze pokračovat v moderování a bodování. Otevření moderování samo štítek nepřepíná.'],
  ['Dokončeno', 'Registrace a zápis bodů jsou uzavřené. Výsledky si můžete přečíst a samostatně zveřejnit.'],
] as const;

export const startHere = 'Chybí Otevřít moderování akce? V detailu akce použijte Dokončit přípravu. Vyberte kvíz a stiskněte Připravit ke hraní. Dostupné úkony závisí i na oprávnění k dané akci.';

const step = (kde: string, tlačítko: string, výsledek: string) => ({ kde, tlačítko, výsledek });
const problem = (hláška: string, řešení: string) => ({ hláška, řešení });

export const chapters = [
  {
    id: 'obsah', letter: 'A', title: 'Obsah kvízu', when: 'Kdykoli předem',
    intro: 'V knihovně připravujete obsah. Pro večer s týmy a body pak otevřete akci podle B a C. Samostatné „Spustit kvíz“ v knihovně slouží k promítání mimo akci.',
    steps: [
      step('Kvízy', '+ Nový kvíz', 'Otevře se formulář nového kvízu.'),
      step('Nový kvíz', 'Název kvízu', 'Zadejte název, který později poznáte ve výběru pro akci.'),
      step('Nový kvíz', 'Vytvořit', 'V editoru už máte první kolo s otázkou.'),
      step('Editor → osnova', 'Vyberte první otázku', 'Vpravo se otevře její obsah. Na telefonu použijte panel Obsah.'),
      step('Editor → otázka', 'Otázka *', 'Napište zadání pro sál.'),
      step('Editor → volná odpověď', 'Správná odpověď *', 'Doplňte řešení pro obsluhu.'),
      step('Editor', 'Uložit vše', 'Po uložení se objeví „Uloženo“.'),
      step('Koncept otázky', 'Dokončit otázku', 'Vyplněná otázka se označí jako dokončená. Samotné Uložit vše může uložit i koncept.'),
      step('Osnova → mezera v kole', 'Přidat sem', 'Otevře se nabídka typů snímků.'),
      step('Přidat do osnovy', 'Otázka s obrázkem', 'Vznikne místo pro obrázek. Další volby zahrnují Volná odpověď, Výběr z možností (ABCD), Otázka se zvukem a Otázka s videem.'),
      step('Média otázky', 'Nahrát z počítače', 'Vyberete soubor pro zvolený typ otázky. Počkejte na dokončení přenosu.'),
      step('Zvuk či video → Ukázka', 'Začátek ukázky', 'Zadejte čas, od kterého chcete přehrávat.'),
      step('Zvuk či video → Ukázka', 'Konec ukázky', 'Nastavte pozdější čas uvnitř nahrávky. Doplňte zadání a řešení jako u první otázky.'),
      step('Osnova → dole', '+ Přidat kolo', 'Do osnovy přibude další kolo. Otázky doplňte stejně jako v prvním.'),
      step('Editor po úpravách', 'Uložit vše', 'Uložené snímky jsou připravené ke zkoušce.'),
      step('Editor', 'Zkouška', 'Spustí se soukromé přehrávání bez živého vysílání.'),
      step('Soukromá zkouška', 'Zavřít zkoušku', 'Vrátíte se do editoru.'),
    ],
    problems: [
      problem('Nejprve uložte rozepsané změny.', 'Počkejte na nahrání médií. Použijte Uložit vše. Zkouška potřebuje alespoň jeden přehratelný snímek.'),
    ],
  },
  {
    id: 'akce', letter: 'B', title: 'Akce a registrace', when: '1–3 týdny předem',
    intro: 'Registrace můžete otevřít ještě před výběrem kvízu. Zveřejnění otevře přihlašování týmů. Moderování odemknete v kapitole C.',
    steps: [
      step('Akce', 'Vytvořit akci', 'Otevře se formulář večera.'),
      step('Základní údaje', 'Název akce', 'Zadejte název pro hráče.'),
      step('Základní údaje', 'Datum a čas v Praze', 'Zvolte začátek podle pražského času.'),
      step('Základní údaje', 'Místo', 'Napište název podniku.'),
      step('Základní údaje', 'Veřejné upřesnění místa', 'Doplňte adresu nebo cestu do sálu.'),
      step('Cena akce', 'Způsob účtování', 'Vyberte Za tým, Za celou akci nebo Dle dohody.'),
      step('Cena akce', 'Cena v Kč', 'Při pevné ceně zadejte celé koruny.'),
      step('Kapacita a velikost týmů', 'Maximální počet týmů', 'Nastavte počet míst pro týmy.'),
      step('Kapacita a velikost týmů', 'Minimální počet členů týmu', 'Zvolte dolní hranici velikosti týmu.'),
      step('Kapacita a velikost týmů', 'Maximální počet členů týmu', 'Zvolte horní hranici, nejvýše čtyři hráče.'),
      step('Dole ve formuláři', 'Vytvořit akci', 'V detailu vidíte stav Naplánováno.'),
      step('Detail → Veřejná viditelnost', 'Zveřejnit a otevřít registrace', 'Objeví se potvrzovací okno.'),
      step('Potvrzovací okno', 'Zveřejnit a otevřít registrace', 'Do začátku akce se mohou hlásit týmy podle volné kapacity.'),
      step('Detail → Přihlášení týmů', 'Kopírovat odkaz', 'Ve schránce je veřejný odkaz na formulář.'),
      step('Přihlášení týmů', 'Zobrazit QR', 'Objeví se kód pro hráče.'),
      step('Detail → Týmy a kapacita', 'Spravovat týmy a registrace', 'Uvidíte přihlášené týmy.'),
      step('Registrované týmy', '+ Přidat tým', 'Otevře se ruční přihlášení na místě.'),
      step('Přidat tým', 'Název týmu', 'Vyplňte jméno do výsledků.'),
      step('Přidat tým', 'Počet členů', 'Zadejte velikost týmu v povoleném rozmezí.'),
      step('Přidat tým', 'Přidat tým', 'Nový tým je v seznamu. E-mail je volitelný.'),
    ],
    problems: [
      problem('Zadejte celé koruny od 0 do 1 000 000.', 'Do pole Cena v Kč zadejte celé číslo v uvedeném rozsahu.'),
    ],
  },
  {
    id: 'verze', letter: 'C', title: 'Zamknutí kvízu pro akci', when: 'Den předem nebo ráno',
    intro: 'Chybí Otevřít moderování akce? V detailu akce nejdřív zamkněte verzi. Oprava v knihovně se do už připraveného večera sama nepřenese.',
    steps: [
      step('Akce → vybraný večer', 'Dokončit přípravu', 'Přeskočíte dolů do části Kvíz. Zatím se nic nezamklo.'),
      step('Kvíz → Vybrat kvíz', 'Kvíz', 'Vyberte název z knihovny. Uvidíte počet kol a otázek.'),
      step('Kvíz → volitelně', 'Dobrovolná kontrola kvízu', 'Zobrazí se doporučení. Kontrola přípravu neblokuje.'),
      step('Kvíz', 'Připravit ke hraní', 'Stav se změní na Připraveno. Uvidíte číslo verze a s právem moderovat i Otevřít moderování akce.'),
      step('Oprava → editor kvízu', 'Uložit vše', 'Opravená otázka je zatím jen v knihovně.'),
      step('Detail akce → Kvíz', 'Ověřit novější změny v knihovně', 'Porovnejte číslo v knihovně s připravenou verzí. Toto ověření verzi nevymění.'),
      step('Kvíz → výběr pod verzí', 'Aktualizovat kvíz pro akci', 'V rozbalovacím seznamu vyberte opravený kvíz. Zkontrolujte název a kola.'),
      step('Kvíz → tlačítko pod výběrem', 'Aktualizovat kvíz pro akci', 'Změní se číslo připravené verze. Při aktivním moderování nebo uložených bodech se nejprve otevře dialog.'),
      step('Při otevřeném běhu bez otázek', 'Ukončit otevřené moderování, které zatím neukázalo otázku, a změnit verzi.', 'Po dohodě s moderátorem zaškrtněte souhlas s ukončením běhu.'),
      step('Dialog bez bodů', 'Změnit verzi', 'Pokud je změna povolená, připraví se nová verze.'),
      step('Dialog → jsou-li kola slučitelná', 'Ponechat body', 'Přiřazení bodů zůstane zachované. Při neslučitelných kolech změnu zrušte, jinak hrozí ztráta bodů i historie.'),
      step('Dialog → po kontrole', 'Ponechat body a změnit verzi', 'Ověřte novou verzi v detailu. Po změně znovu připravte tisk i zálohu.'),
    ],
    problems: [
      problem('Novější změny v knihovně zatím nejsou ověřené.', 'Klikněte na Ověřit novější změny v knihovně. Je-li verze novější, zopakujte výběr a aktualizaci.'),
      problem('Kvíz právě běží a sál už viděl otázky. Verzi nelze změnit. Nejprve ukončete moderování tlačítkem Ukončit kvíz.', 'Během hry verzi neměňte. Pokud sál ještě otázky neviděl, může dialog nabídnout ukončení běhu. Nejdřív se domluvte s moderátorem.'),
      problem('Výběr zdrojového kvízu vyžaduje správu akce a přístup ke kvízu včetně odpovědí a exportu.', 'Požádejte správce o kontrolu oprávnění k této akci a tomuto kvízu.'),
    ],
  },
  {
    id: 'materialy', letter: 'D', title: 'Tisk, rozhodčí a záloha', when: 'Po zamčení',
    intro: 'Tisk, bodování i záloha používají stejnou verzi. Záloha vyžaduje zapnutý offline režim a příslušná oprávnění. Soukromý odkaz rozhodčího lze vydat dřív, používat se dá až po přípravě.',
    steps: [
      step('Detail → Tisk a materiály', 'Otevřít tisk a materiály', 'V tiskovém centru vyberete dokument.'),
      step('Tisk pro týmy', 'Hrací arch pro hráče', 'Náhled archu neobsahuje řešení.'),
      step('Náhled hráčského archu', 'Stáhnout PDF', 'Soubor pro hráče je připraven k tisku.'),
      step('Tisk pro obsluhu', 'Bodovací tabulka podle týmů / hráčů', 'S přijatými týmy získáte přehled pro zápis na papír.'),
      step('Tisk pro rozhodčího', 'Klíč správných odpovědí', 'Objeví se upozornění na soukromý obsah. Jinou možností je Hrací arch se správnými odpověďmi.'),
      step('Soukromý dokument', 'Otevřít dokument se správnými odpověďmi', 'S příslušným oprávněním se zobrazí řešení.'),
      step('Soukromý náhled', 'Stáhnout PDF se správnými odpověďmi', 'Výtisk patří pouze rozhodčímu nebo obsluze.'),
      step('Detail → Přístupy rozhodčích', 'Označení rozhodčího', 'Napište, komu přístup patří.'),
      step('Přístupy rozhodčích', 'Platnost přístupu rozhodčího do', 'Zkontrolujte, že pokryje celý večer. Odkaz lze vystavit nejvýše na 30 dnů.'),
      step('Přístupy rozhodčích', 'Vydat přístup rozhodčího', 'Získáte soukromý odkaz na bodování bez přihlášení. Rozhodčí vidí týmy a body, odpovědi má na papíře.'),
      step('Soukromý QR rozhodčího', 'Kopírovat soukromý odkaz', 'Odkaz předejte pouze danému rozhodčímu. Po skrytí jej znovu neuvidíte.'),
      step('Alternativa k odkazu', 'Stáhnout QR PNG', 'Soukromý kód zpřístupní stejné bodování. Při ztrátě použijte Obnovit klíč. Starý odkaz přestane fungovat.'),
      step('Detail → Kvíz bez připojení', 'Stáhnout offline zálohu', 'Ověřte stav týmů a počet chybějících médií. Po změnách udělejte novou zálohu.'),
      step('Po přípravě zálohy', 'Uložit ZIP', 'Po stažení znovu ověřte chybějící média. ZIP i rozbalená složka obsahují odpovědi bez hesla. Uchovejte je v soukromí.'),
    ],
    problems: [
      problem('Nejdříve připravte kvíz pro tuto akci', 'V detailu akce proveďte C. Před zamčením se centrum otevře bez podkladů.'),
      problem('Platnost přístupu musí být v budoucnosti a nejvýše 30 dnů dopředu.', 'Nastavte konec po dohrání. U vzdálenějšího termínu vydejte odkaz později.'),
      problem('Zatím nejsou potvrzené týmy. Záloha bude sloužit jen k promítání.', 'Přidejte týmy podle B a stáhněte nový ZIP.'),
    ],
  },
  {
    id: 'moderovani', letter: 'E', title: 'Projektor a moderování', when: 'Na místě • online',
    intro: 'Nastavte rozšířenou plochu. Při zrcadlení by hráči viděli i řešení. Na notebooku zůstává soukromé ovládání, na plátno patří jen projektor.',
    steps: [
      step('Nastavení obrazovek notebooku', 'Rozšířit plochu', 'Na plátně je samostatná plocha. Název volby závisí na systému.'),
      step('Detail akce → volitelně', 'Připravit večer', 'Ověří se dostupnost šesti služeb. Zamčení kvízu probíhá zvlášť podle C.'),
      step('Detail připravené akce', 'Otevřít moderování akce', 'Otevře se ovládání večera. Při návratu můžete navázat na otevřené moderování.'),
      step('Moderování', 'Otevřít projektor', 'V novém okně se objeví uvítání. V náhledu moderátora před prvním snímkem uvidíte „Projektor čeká“.'),
      step('Plocha notebooku', 'Přetáhněte okno projektoru na plátno', 'Na notebooku stále vidíte odpovědi a ovládání.'),
      step('Okno projektoru', 'Celá obrazovka · F', 'Promítání vyplní plátno. Klávesa F funguje v okně projektoru.'),
      step('Moderování → ztracené okno', 'Aktivovat okno', 'Již otevřený projektor se přihlásí o pozornost.'),
      step('Moderování', 'Další →', 'Sál uvidí první nebo další snímek. Funguje i šipka doprava nebo mezerník.'),
      step('Moderování → návrat', '← Předchozí', 'Vrátíte se o snímek. Funguje i šipka doleva.'),
      step('Moderování → zkratka', 'Přejít na otázku', 'Otevře se výběr pro mimořádný skok. Běžně pokračujte přes Další →.'),
      step('Otázka → až po čase na odpověď', 'Odhalit odpověď', 'Řešení se objeví v sále.'),
      step('Odhalená otázka', 'Skrýt odpověď', 'Řešení znovu zmizí.'),
      step('Zvuk nebo video', 'Play', 'Spustí se ukázka. Zvukovou otázku přehrává zařízení moderátora.'),
      step('Běžící ukázka', 'Stop', 'Přehrávání se zastaví.'),
      step('Opakování ukázky', 'Pustit znovu', 'Ukázka se přehraje od nastaveného začátku.'),
      step('Rekapitulace kola', 'Odhalit další odpověď', 'Ukážete další řešení. Opakujte podle potřeby.'),
    ],
    problems: [
      problem('Prohlížeč zablokoval otevření projektoru. Povolte vyskakovací okna a zkuste to znovu.', 'Povolte vyskakovací okna pro justkviz.cz. Znovu klikněte na Otevřít projektor.'),
      problem('Dokončit přípravu', 'Toto tlačítko vede do části Kvíz. Ověřte připravenou verzi podle C. Pokud už existuje, zkontrolujte stav akce a právo moderovat.'),
    ],
  },
  {
    id: 'body', letter: 'F', title: 'Body a průběžné výsledky', when: 'Po každém kole',
    intro: 'Rozhodčí použije svůj soukromý odkaz. Obsluha může zapisovat v detailu akce. Jen moderátor posílá výsledky do sálu.',
    steps: [
      step('Detail akce → Bodování', 'Otevřít bodování', 'Uvidíte týmy a kola připravené verze. Z moderování vede odkaz Týmy a bodování ↗ v části Poznámky a další obsah.'),
      step('Rozhodčí → telefon', 'Otevřete soukromý odkaz nebo QR', 'Bez přihlášení uvidíte Bodování a název akce. Odkaz nikomu nepřeposílejte.'),
      step('Rozhodčí → Bodování', 'Kolo', 'Vyberte právě dohrané kolo. Pokračujte zápisem do řádků týmů.'),
      step('Obsluha → Bodování', 'Kolo připraveného kvízu', 'Vyberte právě dohrané kolo.'),
      step('Řádek každého týmu', 'Zapište součet za toto kolo', 'Použijte celé body nebo půlbody, třeba 2,5. Zapište i 0. Prázdné pole uložené body nemaže.'),
      step('Pod seznamem týmů', 'Uložit body celého kola', 'Porovnejte počet týmů s uloženými body s celkovým počtem. V ukázce má být 8 / 8.'),
      step('Moderování → Výsledky akce', 'Průběžné výsledky', 'Náhled průběžných výsledků vidíte jen vy. Zkontrolujte pořadí a úplnost právě odehraných kol.'),
      step('Při chybě v náhledu', 'Zavřít náhled', 'Sál pořadí neuvidí. Po opravě bodů otevřete nový náhled.'),
      step('Po kontrole náhledu', 'Ukázat sálu', 'Na projektoru se zobrazí průběžná tabulka.'),
      step('Moderování', 'Zavřít průběžné výsledky', 'Vrátíte se ke hře.'),
      step('Moderování', 'Další →', 'Pokračujete v programu. Po dalším kole postup zopakujte.'),
    ],
    problems: [
      problem('Zadejte nezáporné body po půlbodech, například 0 nebo 2,5.', 'Opravte hodnotu na násobek půl bodu. Uložte celé kolo.'),
      problem('Doplňte důvod u každé opravy nebo vrácení na nezadáno.', 'Vyplňte Důvod opravy u změněného týmu. Pro skutečné smazání uložené hodnoty slouží Vrátit na nezadáno.'),
      problem('Neúplné výsledky', 'Upozornění se může objevit i kvůli budoucím kolům. Ověřte odehraná kola. Chybějí-li body, zavřete náhled, doplňte je včetně nul a znovu otevřete výsledky.'),
    ],
  },
  {
    id: 'finale', letter: 'G', title: 'Finále a dokončení akce', when: 'Na konci večera',
    intro: 'Do finále pokračujte přes Další →. „Ukončit kvíz“ ukončí jen moderování. K uzavření celé akce potřebujete oprávnění ke správě akce.',
    steps: [
      step('Moderování → volitelně předem', 'Náhled závěrečné show', 'Uvidíte soukromou ukázku s vymyšlenými týmy. Projektor se nezmění.'),
      step('Ukázka finální show', 'Další krok', 'Nacvičíte další krok vyhlášení.'),
      step('Ukázka finální show', 'Zavřít náhled', 'Vrátíte se ke skutečné hře.'),
      step('Po poslední rekapitulaci', 'Další →', 'Pokračujte po snímcích včetně případného poděkování. Před závěrem se spustí kontrola finále.'),
      step('Finále čeká na body', 'Otevřít bodování ↗', 'V nové kartě uvidíte bodování. Chybějící týmy jsou v dialogu vypsané po kolech.'),
      step('Bodování → příslušné kolo', 'Doplňte chybějící součet', 'Každý tým musí mít výsledek ve všech kolech včetně nul.'),
      step('Pod seznamem týmů', 'Uložit body celého kola', 'Uložte opravy v každém neúplném kole.'),
      step('Zpět v dialogu finále', 'Zkontrolovat znovu', 'Po doplnění všech bodů může začít vyhlášení.'),
      step('Finální vyhlášení', 'Odhalit další místo', 'Sál vidí další místo. Opakujte od posledního až po vítěze.'),
      step('Při více stranách', 'Další strana výsledků', 'Otevře se další část výsledků.'),
      step('Po odhalení vítěze', 'Zobrazit konečné pořadí', 'Sál uvidí konečnou tabulku.'),
      step('Moderování', 'Další →', 'Přejdete k závěru kvízu.'),
      step('Moderování', 'Další možnosti', 'Zobrazí se volby ukončení.'),
      step('Po kontrole výsledků', 'Dokončit akci a ukončit kvíz', 'Končí promítání, registrace i zápis bodů. Akce má stav Dokončeno.'),
      step('Detail dokončené akce', 'Zobrazit výsledky', 'Konečné pořadí je k přečtení.'),
      step('Detail → Konečné výsledky', 'Zveřejnit konečné výsledky', 'Volitelně otevřete potvrzení zveřejnění na webu.'),
      step('Po kontrole zveřejnění', 'Potvrdit zveřejnění výsledků', 'Výsledky jsou veřejné.'),
    ],
    problems: [
      problem('Finále čeká na body', 'Podle seznamu doplňte body i nuly. Po uložení použijte Zkontrolovat znovu.'),
      problem('Akci dokončí správce', 'Požádejte kolegu s oprávněním ke správě akce o dokončení. Samotné Ukončit kvíz večer neuzavře.'),
    ],
  },
  {
    id: 'offline', letter: 'H', title: 'Když vypadne internet', when: 'Nouzová cesta místo online dokončení',
    intro: 'Použijte jen při výpadku. Potvrzení importu rovnou dokončí akci. Během hry pouze ukládejte místní výsledky. Po běžném dokončení podle G už nic neimportujte.',
    steps: [
      step('Notebook → soukromá záloha z D', 'Rozbalte celý ZIP', 'Soubor HTML i složka s médii zůstanou pohromadě.'),
      step('Rozbalená složka', 'JustKviz-offline.html', 'V prohlížeči se otevře místní ovládání. Záloha odpovídá okamžiku stažení.'),
      step('Místní moderování', 'Otevřít projektor', 'Na rozšířené ploše můžete pokračovat podle E. Zkontrolujte snímek, týmy i dosud zapsané body.'),
      step('Místní moderování', 'Týmy a bodování', 'Otevře se místní tabulka.'),
      step('Tabulka', 'Kolo připraveného kvízu', 'Vyberte odehrané kolo.'),
      step('Řádek týmu', 'Zapište součet za kolo', 'Každému týmu vyplňte i případnou nulu.'),
      step('Pod týmy', 'Uložit body celého kola', 'Body zůstanou místně v prohlížeči.'),
      step('Po každém kole', 'Uložit výsledky', 'Uschovejte nejnovější JSON mimo prohlížeč. Před importem musí být všechna kola kompletní.'),
      step('Po dohrání a návratu připojení', 'Otevřete původní akci', 'Použijte účet, který vytvořil ZIP. Změna týmů nebo připravené verze může import zablokovat.'),
      step('Detail → Kvíz bez připojení', 'Nahrát výsledky z offline zálohy', 'Otevře se výběr souboru.'),
      step('Výběr souboru', 'Vyberte poslední JSON', 'Uvidíte Náhled změn. Při shodě přejděte na kontrolu pořadí.'),
      step('Rozdíl → platí server', 'Ponechat online', 'Zůstane zvolená hodnota z webu.'),
      step('Rozdíl → platí soubor', 'Přepsat ze zálohy', 'Zvolíte hodnotu ze souboru. Vyřešte každý rozdíl zvlášť.'),
      step('Při přepsání', 'Důvod přepsání online bodů', 'Napište, proč je místní výsledek správný.'),
      step('Po vyřešení rozdílů', 'Přepočítat náhled', 'Zkontrolujte změny a výsledné pořadí. Při nejasnostech použijte Zavřít náhled.'),
      step('Jen jednou po poslední kontrole', 'Potvrdit výsledky a dokončit akci', 'Uložíte body, uzavřete registrace a dokončíte akci. Objeví se „Výsledky byly uloženy a akce byla dokončena.“'),
    ],
    problems: [
      problem('Nejdříve doplňte platné body za všechna kola.', 'V místní záloze uložte chybějící body i nuly. Znovu použijte Uložit výsledky.'),
      problem('Vyberte JSON s výsledky této akce.', 'Použijte poslední JSON ze správného večera. ZIP a HTML slouží k přehrání.'),
      problem('Doplňte důvod přepsání online bodů.', 'Vyplňte důvod a zvolte Přepočítat náhled.'),
      problem('Online import podporuje nejvýše 200 výsledků týmů v kolech.', 'U větších akcí přeneste hodnoty podle F a dokončete podle G.'),
    ],
  },
] as const;

export type ChapterId = typeof chapters[number]['id'];

export const quickGuide = [
  ['moderovani', [0, 1, 2, 3, 4, 5, 6, 7, 10, 12, 15]],
  ['body', [0, 3, 4, 5, 6, 8, 9]],
  ['finale', [3, 4, 6, 7, 8, 10, 11, 12, 13]],
] as const satisfies readonly (readonly [ChapterId, readonly number[]])[];

export const videos = [
  {
    id: '01-obsah', chapterIds: ['obsah'], next: '02-akce',
    title: 'Jak JustKvíz funguje a příprava otázek',
    summary: 'Rozlišíte kvíz, akci a připravenou verzi a vyzkoušíte si první otázku.',
    prerequisite: 'Stačí vám přístup k tvorbě kvízů v administraci.',
  },
  {
    id: '02-akce', chapterIds: ['akce'], next: '03-verze',
    title: 'Vytvoření akce a registrace týmů',
    summary: 'Založíte večer, otevřete přihlašování a doplníte tým přímo na místě.',
    prerequisite: 'Potřebujete znát termín, místo a kapacitu sálu.',
  },
  {
    id: '03-verze', chapterIds: ['verze'], next: '04-priprava',
    title: 'Připravit kvíz ke hraní a opravy',
    summary: 'Zamknete správnou verzi pro sál a po úpravě v knihovně ji aktualizujete.',
    prerequisite: 'Akci už máte založenou a kvíz uložený v knihovně.',
  },
  {
    id: '04-priprava', chapterIds: ['materialy'], next: '05-moderovani',
    title: 'Před večerem: tisk, rozhodčí a záloha',
    summary: 'Vytisknete archy, vydáte rozhodčímu soukromý odkaz a uložíte zálohu.',
    prerequisite: 'Kvíz už je pro tuto akci připravený ke hraní.',
  },
  {
    id: '05-moderovani', chapterIds: ['moderovani'], next: '06-body',
    title: 'Moderování večera',
    summary: 'Oddělíte projekci od soukromého ovládání a projdete otázky, média i rekapitulaci.',
    prerequisite: 'Kvíz už je připravený ke hraní a projektor je připojený k notebooku.',
  },
  {
    id: '06-body', chapterIds: ['body', 'finale'], next: '07-offline',
    title: 'Body, průběžné výsledky a finále',
    summary: 'Na telefonu uložíte body za kolo a v moderování ukážete pořadí a vyhlásíte vítěze.',
    prerequisite: 'Akce má připravený kvíz a týmy, rozhodčí má soukromý odkaz.',
  },
  {
    id: '07-offline', chapterIds: ['offline'], next: '04-priprava',
    title: 'Když nejde internet',
    summary: 'Dohrajete večer ze zálohy a po připojení bezpečně přenesete výsledky.',
    prerequisite: 'Potřebujete předem staženou zálohu se správnými týmy.',
  },
] as const satisfies readonly {
  id: string; chapterIds: readonly ChapterId[]; next: string;
  title: string; summary: string; prerequisite: string;
}[];

export type VideoId = typeof videos[number]['id'];
export const tiles = [
  ['Připravuji obsah', ['01-obsah']],
  ['Připravuji akci', ['02-akce', '03-verze', '04-priprava']],
  ['Dnes hraju', ['05-moderovani', '06-body', '07-offline']],
  ['Po akci', ['06-body', '07-offline']],
] as const satisfies readonly (readonly [string, readonly VideoId[]])[];

export function videoFor(chapter: ChapterId) {
  return videos.find(video => video.chapterIds.some(id => id === chapter))!;
}
