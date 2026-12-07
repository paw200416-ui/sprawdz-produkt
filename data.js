// Słowniki po polsku dla danych z Open Food Facts
window.PL = {
  allergens: {
    "gluten":"Gluten","milk":"Mleko (laktoza)","eggs":"Jaja","nuts":"Orzechy","peanuts":"Orzeszki ziemne",
    "soybeans":"Soja","fish":"Ryby","crustaceans":"Skorupiaki","molluscs":"Mięczaki","celery":"Seler",
    "mustard":"Gorczyca","sesame-seeds":"Sezam","sulphur-dioxide-and-sulphites":"Dwutlenek siarki i siarczyny",
    "lupin":"Łubin"
  },
  countries: {
    "poland":"Polska","germany":"Niemcy","france":"Francja","italy":"Włochy","spain":"Hiszpania","united-kingdom":"Wielka Brytania",
    "netherlands":"Holandia","belgium":"Belgia","czech-republic":"Czechy","czechia":"Czechy","slovakia":"Słowacja","austria":"Austria",
    "switzerland":"Szwajcaria","hungary":"Węgry","lithuania":"Litwa","latvia":"Łotwa","estonia":"Estonia","ukraine":"Ukraina",
    "belarus":"Białoruś","russia":"Rosja","romania":"Rumunia","bulgaria":"Bułgaria","greece":"Grecja","portugal":"Portugalia",
    "ireland":"Irlandia","denmark":"Dania","sweden":"Szwecja","norway":"Norwegia","finland":"Finlandia","croatia":"Chorwacja",
    "slovenia":"Słowenia","serbia":"Serbia","turkey":"Turcja","united-states":"USA","canada":"Kanada","mexico":"Meksyk",
    "brazil":"Brazylia","argentina":"Argentyna","chile":"Chile","peru":"Peru","china":"Chiny","japan":"Japonia",
    "south-korea":"Korea Płd.","india":"Indie","thailand":"Tajlandia","vietnam":"Wietnam","indonesia":"Indonezja",
    "australia":"Australia","new-zealand":"Nowa Zelandia","israel":"Izrael","egypt":"Egipt","morocco":"Maroko",
    "south-africa":"RPA","european-union":"Unia Europejska","luxembourg":"Luksemburg","cyprus":"Cypr","malta":"Malta",
    "ecuador":"Ekwador","colombia":"Kolumbia","costa-rica":"Kostaryka","ivory-coast":"Wybrzeże Kości Słoniowej","ghana":"Ghana",
    "kenya":"Kenia","sri-lanka":"Sri Lanka","philippines":"Filipiny","malaysia":"Malezja","world":"Cały świat","moldova":"Mołdawia",
    "georgia":"Gruzja","bosnia-and-herzegovina":"Bośnia i Hercegowina","north-macedonia":"Macedonia Płn.","albania":"Albania"
  },
  // Prefiks GS1 kodu kreskowego -> kraj rejestracji kodu
  gs1: [
    [0,19,"USA / Kanada"],[30,39,"USA"],[60,139,"USA / Kanada"],[300,379,"Francja"],[380,380,"Bułgaria"],[383,383,"Słowenia"],
    [385,385,"Chorwacja"],[387,387,"Bośnia i Hercegowina"],[389,389,"Czarnogóra"],[400,440,"Niemcy"],[450,459,"Japonia"],
    [460,469,"Rosja"],[470,470,"Kirgistan"],[471,471,"Tajwan"],[474,474,"Estonia"],[475,475,"Łotwa"],[476,476,"Azerbejdżan"],
    [477,477,"Litwa"],[478,478,"Uzbekistan"],[479,479,"Sri Lanka"],[480,480,"Filipiny"],[481,481,"Białoruś"],[482,482,"Ukraina"],
    [484,484,"Mołdawia"],[485,485,"Armenia"],[486,486,"Gruzja"],[487,487,"Kazachstan"],[489,489,"Hongkong"],[490,499,"Japonia"],
    [500,509,"Wielka Brytania"],[520,521,"Grecja"],[528,528,"Liban"],[529,529,"Cypr"],[530,530,"Albania"],[531,531,"Macedonia Płn."],
    [535,535,"Malta"],[539,539,"Irlandia"],[540,549,"Belgia / Luksemburg"],[560,560,"Portugalia"],[569,569,"Islandia"],
    [570,579,"Dania"],[590,590,"Polska"],[594,594,"Rumunia"],[599,599,"Węgry"],[600,601,"RPA"],[608,608,"Bahrajn"],[609,609,"Mauritius"],
    [611,611,"Maroko"],[613,613,"Algieria"],[616,616,"Kenia"],[619,619,"Tunezja"],[621,621,"Syria"],[622,622,"Egipt"],
    [624,624,"Libia"],[625,625,"Jordania"],[626,626,"Iran"],[627,627,"Kuwejt"],[628,628,"Arabia Saudyjska"],[629,629,"ZEA"],
    [640,649,"Finlandia"],[690,699,"Chiny"],[700,709,"Norwegia"],[729,729,"Izrael"],[730,739,"Szwecja"],[740,745,"Ameryka Środkowa"],
    [746,746,"Dominikana"],[750,750,"Meksyk"],[754,755,"Kanada"],[759,759,"Wenezuela"],[760,769,"Szwajcaria"],[770,771,"Kolumbia"],
    [773,773,"Urugwaj"],[775,775,"Peru"],[777,777,"Boliwia"],[778,779,"Argentyna"],[780,780,"Chile"],[784,784,"Paragwaj"],
    [786,786,"Ekwador"],[789,790,"Brazylia"],[800,839,"Włochy"],[840,849,"Hiszpania"],[850,850,"Kuba"],[858,858,"Słowacja"],
    [859,859,"Czechy"],[860,860,"Serbia"],[865,865,"Mongolia"],[867,867,"Korea Płn."],[868,869,"Turcja"],[870,879,"Holandia"],
    [880,880,"Korea Płd."],[884,884,"Kambodża"],[885,885,"Tajlandia"],[888,888,"Singapur"],[890,890,"Indie"],[893,893,"Wietnam"],
    [896,896,"Pakistan"],[899,899,"Indonezja"],[900,919,"Austria"],[930,939,"Australia"],[940,949,"Nowa Zelandia"],[955,955,"Malezja"],
    [958,958,"Makau"]
  ],
  nutrients: [
    ["energy-kcal","Kalorie","kcal",null],["fat","Tłuszcz","g","fat"],["saturated-fat","w tym nasycone","g","saturated-fat"],
    ["carbohydrates","Węglowodany","g",null],["sugars","w tym cukry","g","sugars"],["fiber","Błonnik","g",null],
    ["proteins","Białko","g",null],["salt","Sól","g","salt"]
  ],
  levels: {low:"niska",moderate:"średnia",high:"wysoka"},
  nutriscore: {a:"Bardzo dobra jakość odżywcza",b:"Dobra jakość odżywcza",c:"Średnia jakość odżywcza",d:"Słaba jakość odżywcza",e:"Zła jakość odżywcza"},
  nova: {1:"Nieprzetworzone",2:"Składniki kulinarne",3:"Przetworzone",4:"Ultraprzetworzone"},
  eco: {"a-plus":"Minimalny wpływ",f:"Bardzo duży wpływ",a:"Bardzo mały wpływ",b:"Mały wpływ",c:"Średni wpływ",d:"Duży wpływ",e:"Bardzo duży wpływ"}
};
