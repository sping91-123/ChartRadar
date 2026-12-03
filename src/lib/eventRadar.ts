const originalIssuers = [
  {symbol:"NVDA", cik:"0001045810", name:"엔비디아", alias:"NVIDIA"},
  {symbol:"AAPL", cik:"0000320193", name:"애플", alias:"Apple"},
  {symbol:"MSFT", cik:"0000789019", name:"마이크로소프트", alias:"Microsoft"},
  {symbol:"GOOGL", cik:"0001652044", name:"알파벳", alias:"Alphabet Google 구글"},
  {symbol:"AMZN", cik:"0001018724", name:"아마존", alias:"Amazon"},
  {symbol:"META", cik:"0001326801", name:"메타", alias:"Meta Platforms"},
  {symbol:"TSLA", cik:"0001318605", name:"테슬라", alias:"Tesla"},
  {symbol:"AVGO", cik:"0001730168", name:"브로드컴", alias:"Broadcom"},
  {symbol:"AMD", cik:"0000002488", name:"어드밴스드 마이크로 디바이시스", alias:"AMD Advanced Micro Devices"},
  {symbol:"MU", cik:"0000723125", name:"마이크론", alias:"Micron"},
  {symbol:"TSM", cik:"0001046179", name:"TSMC", alias:"Taiwan Semiconductor 대만 반도체"},
  {symbol:"ASML", cik:"0000937966", name:"ASML", alias:"에이에스엠엘"},
  {symbol:"INTC", cik:"0000050863", name:"인텔", alias:"Intel"},
  {symbol:"QCOM", cik:"0000804328", name:"퀄컴", alias:"Qualcomm"},
  {symbol:"ORCL", cik:"0001341439", name:"오라클", alias:"Oracle"},
  {symbol:"CRM", cik:"0001108524", name:"세일즈포스", alias:"Salesforce"},
  {symbol:"NFLX", cik:"0001065280", name:"넷플릭스", alias:"Netflix"},
  {symbol:"DIS", cik:"0001744489", name:"디즈니", alias:"Walt Disney"},
  {symbol:"JPM", cik:"0000019617", name:"JP모건 체이스", alias:"JPMorgan Chase"},
  {symbol:"BAC", cik:"0000070858", name:"뱅크오브아메리카", alias:"Bank of America"},
  {symbol:"V", cik:"0001403161", name:"비자", alias:"Visa"},
  {symbol:"MA", cik:"0001141391", name:"마스터카드", alias:"Mastercard"},
  {symbol:"WMT", cik:"0000104169", name:"월마트", alias:"Walmart"},
  {symbol:"COST", cik:"0000909832", name:"코스트코", alias:"Costco"},
  {symbol:"KO", cik:"0000021344", name:"코카콜라", alias:"Coca-Cola"},
  {symbol:"PEP", cik:"0000077476", name:"펩시코", alias:"PepsiCo"},
  {symbol:"LLY", cik:"0000059478", name:"일라이 릴리", alias:"Eli Lilly"},
  {symbol:"JNJ", cik:"0000200406", name:"존슨앤드존슨", alias:"Johnson Johnson"},
  {symbol:"UNH", cik:"0000731766", name:"유나이티드헬스", alias:"UnitedHealth"},
  {symbol:"NVO", cik:"0000353278", name:"노보 노디스크", alias:"Novo Nordisk"},
  {symbol:"CVX", cik:"0000093410", name:"셰브론", alias:"Chevron"},
  {symbol:"XOM", cik:"0002115436", name:"엑슨모빌", alias:"Exxon Mobil"},
  {symbol:"TTE", cik:"0000879764", name:"토탈에너지스", alias:"TotalEnergies"},
  {symbol:"BHP", cik:"0000811809", name:"BHP 그룹", alias:"BHP Group"},
  {symbol:"GE", cik:"0000040545", name:"GE 에어로스페이스", alias:"GE Aerospace"},
  {symbol:"CAT", cik:"0000018230", name:"캐터필러", alias:"Caterpillar"},
  {symbol:"BA", cik:"0000012927", name:"보잉", alias:"Boeing"},
  {symbol:"SHOP", cik:"0001594805", name:"쇼피파이", alias:"Shopify"}
];
// SEC company_tickers_exchange.json. CIK, exchange and ticker must also match the issuer's submissions.
export const expandedStockIssuers=[
  {symbol:"COIN",cik:"0001679788",name:"코인베이스",alias:"Coinbase Global, Inc.",exchange:"Nasdaq"},
  {symbol:"CRCL",cik:"0001876042",name:"서클",alias:"Circle Internet Group, Inc.",exchange:"NYSE"},
  {symbol:"HOOD",cik:"0001783879",name:"로빈후드",alias:"Robinhood Markets, Inc.",exchange:"Nasdaq"},
  {symbol:"MSTR",cik:"0001050446",name:"스트래티지 마이크로스트래티지",alias:"Strategy Inc",exchange:"Nasdaq"},
  {symbol:"MARA",cik:"0001507605",name:"마라 홀딩스",alias:"MARA Holdings, Inc.",exchange:"Nasdaq"},
  {symbol:"RIOT",cik:"0001167419",name:"라이엇 플랫폼스",alias:"Riot Platforms, Inc.",exchange:"Nasdaq"},
  {symbol:"CLSK",cik:"0000827876",name:"클린스파크",alias:"CLEANSPARK, INC.",exchange:"Nasdaq"},
  {symbol:"BMNR",cik:"0001829311",name:"비트마인",alias:"BITMINE IMMERSION TECHNOLOGIES, INC.",exchange:"NYSE"},
  {symbol:"HUT",cik:"0001964789",name:"헛에이트",alias:"Hut 8 Corp.",exchange:"Nasdaq"},
  {symbol:"IREN",cik:"0001878848",name:"아이렌",alias:"IREN Ltd",exchange:"Nasdaq"},
  {symbol:"CIFR",cik:"0001819989",name:"사이퍼",alias:"Cipher Digital Inc.",exchange:"Nasdaq"},
  {symbol:"WULF",cik:"0001083301",name:"테라울프",alias:"TERAWULF INC.",exchange:"Nasdaq"},
  {symbol:"GLXY",cik:"0001859392",name:"갤럭시 디지털",alias:"Galaxy Digital Inc.",exchange:"Nasdaq"},
  {symbol:"XYZ",cik:"0001512673",name:"블록 스퀘어",alias:"Block, Inc.",exchange:"NYSE"},
  {symbol:"PYPL",cik:"0001633917",name:"페이팔",alias:"PayPal Holdings, Inc.",exchange:"Nasdaq"},
  {symbol:"SOFI",cik:"0001818874",name:"소파이",alias:"SoFi Technologies, Inc.",exchange:"Nasdaq"},
  {symbol:"AFRM",cik:"0001820953",name:"어펌",alias:"Affirm Holdings, Inc.",exchange:"Nasdaq"},
  {symbol:"NU",cik:"0001691493",name:"누홀딩스",alias:"Nu Holdings Ltd.",exchange:"NYSE"},
  {symbol:"PLTR",cik:"0001321655",name:"팔란티어",alias:"Palantir Technologies Inc.",exchange:"Nasdaq"},
  {symbol:"APP",cik:"0001751008",name:"앱러빈",alias:"AppLovin Corp",exchange:"Nasdaq"},
  {symbol:"SNOW",cik:"0001640147",name:"스노우플레이크",alias:"Snowflake Inc.",exchange:"NYSE"},
  {symbol:"DDOG",cik:"0001561550",name:"데이터독",alias:"Datadog, Inc.",exchange:"Nasdaq"},
  {symbol:"NET",cik:"0001477333",name:"클라우드플레어",alias:"Cloudflare, Inc.",exchange:"NYSE"},
  {symbol:"CRWD",cik:"0001535527",name:"크라우드스트라이크",alias:"CrowdStrike Holdings, Inc.",exchange:"Nasdaq"},
  {symbol:"PANW",cik:"0001327567",name:"팔로알토 네트웍스",alias:"Palo Alto Networks Inc",exchange:"Nasdaq"},
  {symbol:"FTNT",cik:"0001262039",name:"포티넷",alias:"Fortinet, Inc.",exchange:"Nasdaq"},
  {symbol:"ZS",cik:"0001713683",name:"지스케일러",alias:"Zscaler, Inc.",exchange:"Nasdaq"},
  {symbol:"MDB",cik:"0001441816",name:"몽고디비",alias:"MongoDB, Inc.",exchange:"Nasdaq"},
  {symbol:"TEAM",cik:"0001650372",name:"아틀라시안",alias:"Atlassian Corp",exchange:"Nasdaq"},
  {symbol:"NOW",cik:"0001373715",name:"서비스나우",alias:"ServiceNow, Inc.",exchange:"NYSE"},
  {symbol:"WDAY",cik:"0001327811",name:"워크데이",alias:"Workday, Inc.",exchange:"Nasdaq"},
  {symbol:"ADBE",cik:"0000796343",name:"어도비",alias:"ADOBE INC.",exchange:"Nasdaq"},
  {symbol:"INTU",cik:"0000896878",name:"인튜이트",alias:"INTUIT INC.",exchange:"Nasdaq"},
  {symbol:"ACN",cik:"0001467373",name:"액센츄어",alias:"Accenture plc",exchange:"NYSE"},
  {symbol:"IBM",cik:"0000051143",name:"아이비엠",alias:"INTERNATIONAL BUSINESS MACHINES CORP",exchange:"NYSE"},
  {symbol:"CSCO",cik:"0000858877",name:"시스코",alias:"CISCO SYSTEMS, INC.",exchange:"Nasdaq"},
  {symbol:"DELL",cik:"0001571996",name:"델",alias:"Dell Technologies Inc.",exchange:"NYSE"},
  {symbol:"HPE",cik:"0001645590",name:"휴렛팩커드 엔터프라이즈",alias:"Hewlett Packard Enterprise Co",exchange:"NYSE"},
  {symbol:"HPQ",cik:"0000047217",name:"에이치피",alias:"HP INC",exchange:"NYSE"},
  {symbol:"SMCI",cik:"0001375365",name:"슈퍼마이크로",alias:"Super Micro Computer, Inc.",exchange:"Nasdaq"},
  {symbol:"ANET",cik:"0001596532",name:"아리스타 네트웍스",alias:"Arista Networks, Inc.",exchange:"NYSE"},
  {symbol:"VRT",cik:"0001674101",name:"버티브",alias:"Vertiv Holdings Co",exchange:"NYSE"},
  {symbol:"CRWV",cik:"0001769628",name:"코어위브",alias:"CoreWeave, Inc.",exchange:"Nasdaq"},
  {symbol:"NBIS",cik:"0001513845",name:"네비우스",alias:"Nebius Group N.V.",exchange:"Nasdaq"},
  {symbol:"DOCN",cik:"0001582961",name:"디지털오션",alias:"DigitalOcean Holdings, Inc.",exchange:"NYSE"},
  {symbol:"AMAT",cik:"0000006951",name:"어플라이드 머티어리얼즈",alias:"APPLIED MATERIALS INC /DE",exchange:"Nasdaq"},
  {symbol:"LRCX",cik:"0000707549",name:"램리서치",alias:"LAM RESEARCH CORP",exchange:"Nasdaq"},
  {symbol:"KLAC",cik:"0000319201",name:"케이엘에이",alias:"KLA CORP",exchange:"Nasdaq"},
  {symbol:"TXN",cik:"0000097476",name:"텍사스 인스트루먼트",alias:"TEXAS INSTRUMENTS INC",exchange:"Nasdaq"},
  {symbol:"ADI",cik:"0000006281",name:"아날로그 디바이시스",alias:"ANALOG DEVICES INC",exchange:"Nasdaq"},
  {symbol:"NXPI",cik:"0001413447",name:"NXP 반도체",alias:"NXP Semiconductors N.V.",exchange:"Nasdaq"},
  {symbol:"MRVL",cik:"0001835632",name:"마벨 테크놀로지",alias:"Marvell Technology, Inc.",exchange:"Nasdaq"},
  {symbol:"ARM",cik:"0001973239",name:"암 홀딩스",alias:"ARM HOLDINGS PLC /UK",exchange:"Nasdaq"},
  {symbol:"MCHP",cik:"0000827054",name:"마이크로칩 테크놀로지",alias:"MICROCHIP TECHNOLOGY INC",exchange:"Nasdaq"},
  {symbol:"MPWR",cik:"0001280452",name:"모놀리식 파워 시스템스",alias:"MONOLITHIC POWER SYSTEMS, INC.",exchange:"Nasdaq"},
  {symbol:"WDC",cik:"0000106040",name:"웨스턴디지털",alias:"WESTERN DIGITAL CORP",exchange:"Nasdaq"},
  {symbol:"SNDK",cik:"0002023554",name:"샌디스크",alias:"Sandisk Corp",exchange:"Nasdaq"},
  {symbol:"STX",cik:"0001137789",name:"시게이트",alias:"Seagate Technology Holdings plc",exchange:"Nasdaq"},
  {symbol:"CDNS",cik:"0000813672",name:"케이던스",alias:"CADENCE DESIGN SYSTEMS INC",exchange:"Nasdaq"},
  {symbol:"SNPS",cik:"0000883241",name:"시놉시스",alias:"SYNOPSYS INC",exchange:"Nasdaq"},
  {symbol:"TER",cik:"0000097210",name:"테라다인",alias:"TERADYNE, INC",exchange:"Nasdaq"},
  {symbol:"ASX",cik:"0001122411",name:"ASE 테크놀로지",alias:"ASE Technology Holding Co., Ltd.",exchange:"NYSE"},
  {symbol:"AMKR",cik:"0001047127",name:"앰코 테크놀로지",alias:"AMKOR TECHNOLOGY, INC.",exchange:"Nasdaq"},
  {symbol:"CIEN",cik:"0000936395",name:"시에나",alias:"CIENA CORP",exchange:"NYSE"},
  {symbol:"LITE",cik:"0001633978",name:"루멘텀",alias:"Lumentum Holdings Inc.",exchange:"Nasdaq"},
  {symbol:"COHR",cik:"0000820318",name:"코히런트",alias:"COHERENT CORP.",exchange:"NYSE"},
  {symbol:"DE",cik:"0000315189",name:"존디어",alias:"DEERE & CO",exchange:"NYSE"},
  {symbol:"HON",cik:"0000773840",name:"허니웰",alias:"HONEYWELL INTERNATIONAL INC",exchange:"Nasdaq"},
  {symbol:"ETN",cik:"0001551182",name:"이튼",alias:"Eaton Corp plc",exchange:"NYSE"},
  {symbol:"EMR",cik:"0000032604",name:"에머슨 일렉트릭",alias:"EMERSON ELECTRIC CO",exchange:"NYSE"},
  {symbol:"ITW",cik:"0000049826",name:"일리노이 툴 웍스",alias:"ILLINOIS TOOL WORKS INC",exchange:"NYSE"},
  {symbol:"PH",cik:"0000076334",name:"파커 하니핀",alias:"Parker-Hannifin Corp",exchange:"NYSE"},
  {symbol:"CMI",cik:"0000026172",name:"커민스",alias:"CUMMINS INC",exchange:"NYSE"},
  {symbol:"GEV",cik:"0001996810",name:"GE 버노바",alias:"GE Vernova Inc.",exchange:"NYSE"},
  {symbol:"GEHC",cik:"0001932393",name:"GE 헬스케어",alias:"GE HealthCare Technologies Inc.",exchange:"Nasdaq"},
  {symbol:"RTX",cik:"0000101829",name:"알티엑스",alias:"RTX Corp",exchange:"NYSE"},
  {symbol:"LMT",cik:"0000936468",name:"록히드마틴",alias:"LOCKHEED MARTIN CORP",exchange:"NYSE"},
  {symbol:"NOC",cik:"0001133421",name:"노스롭 그루먼",alias:"NORTHROP GRUMMAN CORP /DE/",exchange:"NYSE"},
  {symbol:"GD",cik:"0000040533",name:"제너럴 다이내믹스",alias:"GENERAL DYNAMICS CORP",exchange:"NYSE"},
  {symbol:"LHX",cik:"0000202058",name:"L3해리스",alias:"L3HARRIS TECHNOLOGIES, INC. /DE/",exchange:"NYSE"},
  {symbol:"KTOS",cik:"0001069258",name:"크라토스",alias:"KRATOS DEFENSE & SECURITY SOLUTIONS, INC.",exchange:"Nasdaq"},
  {symbol:"HII",cik:"0001501585",name:"헌팅턴 잉걸스",alias:"HUNTINGTON INGALLS INDUSTRIES, INC.",exchange:"NYSE"},
  {symbol:"AVAV",cik:"0001368622",name:"에어로바이런먼트",alias:"AeroVironment Inc",exchange:"Nasdaq"},
  {symbol:"RKLB",cik:"0001819994",name:"로켓랩",alias:"Rocket Lab Corp",exchange:"Nasdaq"},
  {symbol:"ASTS",cik:"0001780312",name:"AST 스페이스모바일",alias:"AST SpaceMobile, Inc.",exchange:"Nasdaq"},
  {symbol:"LUNR",cik:"0001844452",name:"인튜이티브 머신스",alias:"Intuitive Machines, Inc.",exchange:"Nasdaq"},
  {symbol:"RDW",cik:"0001819810",name:"레드와이어",alias:"Redwire Corp",exchange:"NYSE"},
  {symbol:"PL",cik:"0001836833",name:"플래닛 랩스",alias:"Planet Labs PBC",exchange:"NYSE"},
  {symbol:"SPIR",cik:"0001816017",name:"스파이어 글로벌",alias:"Spire Global, Inc.",exchange:"NYSE"},
  {symbol:"IONQ",cik:"0001824920",name:"아이온큐",alias:"IonQ, Inc.",exchange:"NYSE"},
  {symbol:"RGTI",cik:"0001838359",name:"리게티 컴퓨팅",alias:"Rigetti Computing, Inc.",exchange:"Nasdaq"},
  {symbol:"QBTS",cik:"0001907982",name:"디웨이브 퀀텀",alias:"D-Wave Quantum Inc.",exchange:"Nasdaq"},
  {symbol:"QUBT",cik:"0001758009",name:"퀀텀 컴퓨팅",alias:"Quantum Computing Inc.",exchange:"Nasdaq"},
  {symbol:"OKLO",cik:"0001849056",name:"오클로",alias:"Oklo Inc.",exchange:"NYSE"},
  {symbol:"SMR",cik:"0001822966",name:"뉴스케일 파워",alias:"NUSCALE POWER Corp",exchange:"NYSE"},
  {symbol:"LEU",cik:"0001065059",name:"센트러스 에너지",alias:"CENTRUS ENERGY CORP",exchange:"NYSE"},
  {symbol:"CCJ",cik:"0001009001",name:"카메코",alias:"CAMECO CORP",exchange:"NYSE"},
  {symbol:"CEG",cik:"0001868275",name:"컨스텔레이션 에너지",alias:"Constellation Energy Corp",exchange:"Nasdaq"},
  {symbol:"VST",cik:"0001692819",name:"비스트라",alias:"Vistra Corp.",exchange:"NYSE"},
  {symbol:"NEE",cik:"0000753308",name:"넥스트에라 에너지",alias:"NEXTERA ENERGY INC",exchange:"NYSE"},
  {symbol:"DUK",cik:"0001326160",name:"듀크 에너지",alias:"Duke Energy CORP",exchange:"NYSE"},
  {symbol:"SO",cik:"0000092122",name:"서던 컴퍼니",alias:"SOUTHERN CO",exchange:"NYSE"},
  {symbol:"AEP",cik:"0000004904",name:"아메리칸 일렉트릭 파워",alias:"AMERICAN ELECTRIC POWER CO INC",exchange:"Nasdaq"},
  {symbol:"EXC",cik:"0001109357",name:"엑셀론",alias:"EXELON CORP",exchange:"Nasdaq"},
  {symbol:"FSLR",cik:"0001274494",name:"퍼스트 솔라",alias:"FIRST SOLAR, INC.",exchange:"Nasdaq"},
  {symbol:"ENPH",cik:"0001463101",name:"인페이즈 에너지",alias:"Enphase Energy, Inc.",exchange:"Nasdaq"},
  {symbol:"BE",cik:"0001664703",name:"블룸 에너지",alias:"Bloom Energy Corp",exchange:"NYSE"},
  {symbol:"FLNC",cik:"0001868941",name:"플루언스 에너지",alias:"Fluence Energy, Inc.",exchange:"Nasdaq"},
  {symbol:"COP",cik:"0001163165",name:"코노코필립스",alias:"CONOCOPHILLIPS",exchange:"NYSE"},
  {symbol:"SLB",cik:"0000087347",name:"에스엘비 슐럼버거",alias:"SLB LIMITED/NV",exchange:"NYSE"},
  {symbol:"EOG",cik:"0000821189",name:"이오지 리소시스",alias:"EOG RESOURCES INC",exchange:"NYSE"},
  {symbol:"OXY",cik:"0000797468",name:"옥시덴털",alias:"OCCIDENTAL PETROLEUM CORP /DE/",exchange:"NYSE"},
  {symbol:"MPC",cik:"0001510295",name:"마라톤 페트롤리엄",alias:"Marathon Petroleum Corp",exchange:"NYSE"},
  {symbol:"PSX",cik:"0001534701",name:"필립스66",alias:"Phillips 66",exchange:"NYSE"},
  {symbol:"VLO",cik:"0001035002",name:"발레로 에너지",alias:"VALERO ENERGY CORP/TX",exchange:"NYSE"},
  {symbol:"SHEL",cik:"0001306965",name:"셸",alias:"Shell plc",exchange:"NYSE"},
  {symbol:"BP",cik:"0000313807",name:"비피",alias:"BP PLC",exchange:"NYSE"},
  {symbol:"PBR",cik:"0001119639",name:"페트로브라스",alias:"PETROBRAS - PETROLEO BRASILEIRO SA",exchange:"NYSE"},
  {symbol:"BABA",cik:"0001577552",name:"알리바바",alias:"Alibaba Group Holding Ltd",exchange:"NYSE"},
  {symbol:"PDD",cik:"0001737806",name:"핀둬둬",alias:"PDD Holdings Inc.",exchange:"Nasdaq"},
  {symbol:"JD",cik:"0001549802",name:"징둥닷컴",alias:"JD.com, Inc.",exchange:"Nasdaq"},
  {symbol:"BIDU",cik:"0001329099",name:"바이두",alias:"Baidu, Inc.",exchange:"Nasdaq"},
  {symbol:"NTES",cik:"0001110646",name:"넷이즈",alias:"NetEase, Inc.",exchange:"Nasdaq"},
  {symbol:"SE",cik:"0001703399",name:"씨 리미티드",alias:"Sea Ltd",exchange:"NYSE"},
  {symbol:"MELI",cik:"0001099590",name:"메르카도리브레",alias:"MERCADOLIBRE INC",exchange:"Nasdaq"},
  {symbol:"CPNG",cik:"0001834584",name:"쿠팡",alias:"Coupang, Inc.",exchange:"NYSE"},
  {symbol:"KB",cik:"0001445930",name:"KB금융",alias:"KB Financial Group Inc.",exchange:"NYSE"},
  {symbol:"SHG",cik:"0001263043",name:"신한금융",alias:"SHINHAN FINANCIAL GROUP CO LTD",exchange:"NYSE"},
  {symbol:"WF",cik:"0001264136",name:"우리금융",alias:"WOORI FINANCIAL GROUP INC.",exchange:"NYSE"},
  {symbol:"KT",cik:"0000892450",name:"케이티",alias:"KT CORP",exchange:"NYSE"},
  {symbol:"SKM",cik:"0001015650",name:"SK텔레콤",alias:"SK TELECOM CO LTD",exchange:"NYSE"},
  {symbol:"PKX",cik:"0000889132",name:"포스코홀딩스",alias:"POSCO HOLDINGS INC.",exchange:"NYSE"},
  {symbol:"KEP",cik:"0000887225",name:"한국전력",alias:"KOREA ELECTRIC POWER CORP",exchange:"NYSE"},
  {symbol:"LPL",cik:"0001290109",name:"LG디스플레이",alias:"LG Display Co., Ltd.",exchange:"NYSE"},
  {symbol:"TM",cik:"0001094517",name:"도요타",alias:"TOYOTA MOTOR CORP/",exchange:"NYSE"},
  {symbol:"HMC",cik:"0000715153",name:"혼다",alias:"HONDA MOTOR CO LTD",exchange:"NYSE"},
  {symbol:"SONY",cik:"0000313838",name:"소니",alias:"Sony Group Corp",exchange:"NYSE"},
  {symbol:"SAP",cik:"0001000184",name:"에스에이피",alias:"SAP SE",exchange:"NYSE"},
  {symbol:"NVS",cik:"0001114448",name:"노바티스",alias:"NOVARTIS AG",exchange:"NYSE"},
  {symbol:"AZN",cik:"0000901832",name:"아스트라제네카",alias:"ASTRAZENECA PLC",exchange:"NYSE"},
  {symbol:"SNY",cik:"0001121404",name:"사노피",alias:"Sanofi",exchange:"Nasdaq"},
  {symbol:"GSK",cik:"0001131399",name:"지에스케이",alias:"GSK plc",exchange:"NYSE"},
  {symbol:"HSBC",cik:"0001089113",name:"HSBC 홀딩스",alias:"HSBC HOLDINGS PLC",exchange:"NYSE"},
  {symbol:"UBS",cik:"0001610520",name:"유비에스",alias:"UBS Group AG",exchange:"NYSE"},
  {symbol:"DB",cik:"0001159508",name:"도이체방크",alias:"DEUTSCHE BANK AKTIENGESELLSCHAFT",exchange:"NYSE"},
  {symbol:"C",cik:"0000831001",name:"씨티그룹",alias:"CITIGROUP INC",exchange:"NYSE"},
  {symbol:"GS",cik:"0000886982",name:"골드만삭스",alias:"GOLDMAN SACHS GROUP INC",exchange:"NYSE"},
  {symbol:"MS",cik:"0000895421",name:"모건스탠리",alias:"MORGAN STANLEY",exchange:"NYSE"},
  {symbol:"WFC",cik:"0000072971",name:"웰스파고",alias:"WELLS FARGO & COMPANY/MN",exchange:"NYSE"},
  {symbol:"AXP",cik:"0000004962",name:"아메리칸 익스프레스",alias:"AMERICAN EXPRESS CO",exchange:"NYSE"},
  {symbol:"COF",cik:"0000927628",name:"캐피털원",alias:"CAPITAL ONE FINANCIAL CORP",exchange:"NYSE"},
  {symbol:"BLK",cik:"0002012383",name:"블랙록",alias:"BlackRock, Inc.",exchange:"NYSE"},
  {symbol:"BX",cik:"0001393818",name:"블랙스톤",alias:"Blackstone Inc.",exchange:"NYSE"},
  {symbol:"KKR",cik:"0001404912",name:"케이케이알",alias:"KKR & Co. Inc.",exchange:"NYSE"},
  {symbol:"SCHW",cik:"0000316709",name:"찰스 슈워브",alias:"SCHWAB CHARLES CORP",exchange:"NYSE"},
  {symbol:"CME",cik:"0001156375",name:"CME 그룹",alias:"CME GROUP INC.",exchange:"Nasdaq"},
  {symbol:"ICE",cik:"0001571949",name:"인터콘티넨털 익스체인지",alias:"Intercontinental Exchange, Inc.",exchange:"NYSE"},
  {symbol:"SPGI",cik:"0000064040",name:"S&P 글로벌",alias:"S&P Global Inc.",exchange:"NYSE"},
  {symbol:"MCO",cik:"0001059556",name:"무디스",alias:"MOODYS CORP /DE/",exchange:"NYSE"},
  {symbol:"CB",cik:"0000896159",name:"처브",alias:"Chubb Ltd",exchange:"NYSE"},
  {symbol:"PGR",cik:"0000080661",name:"프로그레시브",alias:"PROGRESSIVE CORP/OH/",exchange:"NYSE"},
  {symbol:"AON",cik:"0000315293",name:"에이온",alias:"Aon plc",exchange:"NYSE"},
  {symbol:"ABBV",cik:"0001551152",name:"애브비",alias:"AbbVie Inc.",exchange:"NYSE"},
  {symbol:"MRK",cik:"0000310158",name:"머크",alias:"Merck & Co., Inc.",exchange:"NYSE"},
  {symbol:"PFE",cik:"0000078003",name:"화이자",alias:"PFIZER INC",exchange:"NYSE"},
  {symbol:"AMGN",cik:"0000318154",name:"암젠",alias:"AMGEN INC",exchange:"Nasdaq"},
  {symbol:"GILD",cik:"0000882095",name:"길리어드 사이언스",alias:"GILEAD SCIENCES, INC.",exchange:"Nasdaq"},
  {symbol:"REGN",cik:"0000872589",name:"리제네론",alias:"REGENERON PHARMACEUTICALS, INC.",exchange:"Nasdaq"},
  {symbol:"VRTX",cik:"0000875320",name:"버텍스 파마슈티컬스",alias:"VERTEX PHARMACEUTICALS INC / MA",exchange:"Nasdaq"},
  {symbol:"BMY",cik:"0000014272",name:"브리스톨 마이어스 스퀴브",alias:"BRISTOL MYERS SQUIBB CO",exchange:"NYSE"},
  {symbol:"MRNA",cik:"0001682852",name:"모더나",alias:"Moderna, Inc.",exchange:"Nasdaq"},
  {symbol:"BNTX",cik:"0001776985",name:"바이오엔테크",alias:"BioNTech SE",exchange:"Nasdaq"},
  {symbol:"ISRG",cik:"0001035267",name:"인튜이티브 서지컬",alias:"INTUITIVE SURGICAL INC",exchange:"Nasdaq"},
  {symbol:"ABT",cik:"0000001800",name:"애보트",alias:"ABBOTT LABORATORIES",exchange:"NYSE"},
  {symbol:"TMO",cik:"0000097745",name:"써모피셔",alias:"THERMO FISHER SCIENTIFIC INC.",exchange:"NYSE"},
  {symbol:"DHR",cik:"0000313616",name:"다나허",alias:"DANAHER CORP /DE/",exchange:"NYSE"},
  {symbol:"BSX",cik:"0000885725",name:"보스턴 사이언티픽",alias:"BOSTON SCIENTIFIC CORP",exchange:"NYSE"},
  {symbol:"SYK",cik:"0000310764",name:"스트라이커",alias:"STRYKER CORP",exchange:"NYSE"},
  {symbol:"MDT",cik:"0001613103",name:"메드트로닉",alias:"Medtronic plc",exchange:"NYSE"},
  {symbol:"CVS",cik:"0000064803",name:"CVS 헬스",alias:"CVS HEALTH Corp",exchange:"NYSE"},
  {symbol:"CI",cik:"0001739940",name:"시그나",alias:"Cigna Group",exchange:"NYSE"},
  {symbol:"ELV",cik:"0001156039",name:"엘리밴스 헬스",alias:"Elevance Health, Inc.",exchange:"NYSE"},
  {symbol:"HCA",cik:"0000860730",name:"HCA 헬스케어",alias:"HCA Healthcare, Inc.",exchange:"NYSE"},
  {symbol:"TTWO",cik:"0000946581",name:"테이크투",alias:"TAKE TWO INTERACTIVE SOFTWARE INC",exchange:"Nasdaq"},
  {symbol:"RBLX",cik:"0001315098",name:"로블록스",alias:"Roblox Corp",exchange:"NYSE"},
  {symbol:"U",cik:"0001810806",name:"유니티",alias:"Unity Software Inc.",exchange:"NYSE"},
  {symbol:"SPOT",cik:"0001639920",name:"스포티파이",alias:"Spotify Technology S.A.",exchange:"NYSE"},
  {symbol:"UBER",cik:"0001543151",name:"우버",alias:"Uber Technologies, Inc",exchange:"NYSE"},
  {symbol:"LYFT",cik:"0001759509",name:"리프트",alias:"Lyft, Inc.",exchange:"Nasdaq"},
  {symbol:"DASH",cik:"0001792789",name:"도어대시",alias:"DoorDash, Inc.",exchange:"Nasdaq"},
  {symbol:"ABNB",cik:"0001559720",name:"에어비앤비",alias:"Airbnb, Inc.",exchange:"Nasdaq"},
  {symbol:"BKNG",cik:"0001075531",name:"부킹 홀딩스",alias:"Booking Holdings Inc.",exchange:"Nasdaq"},
  {symbol:"EXPE",cik:"0001324424",name:"익스피디아",alias:"Expedia Group, Inc.",exchange:"Nasdaq"},
  {symbol:"RCL",cik:"0000884887",name:"로열 캐리비안",alias:"ROYAL CARIBBEAN CRUISES LTD",exchange:"NYSE"},
  {symbol:"CCL",cik:"0000815097",name:"카니발",alias:"Carnival Corp Ltd.",exchange:"NYSE"},
  {symbol:"DAL",cik:"0000027904",name:"델타항공",alias:"DELTA AIR LINES, INC.",exchange:"NYSE"},
  {symbol:"UAL",cik:"0000100517",name:"유나이티드항공",alias:"United Airlines Holdings, Inc.",exchange:"Nasdaq"},
  {symbol:"AAL",cik:"0000006201",name:"아메리칸항공",alias:"American Airlines Group Inc.",exchange:"Nasdaq"},
  {symbol:"FDX",cik:"0001048911",name:"페덱스",alias:"FEDEX CORP",exchange:"NYSE"},
  {symbol:"UPS",cik:"0001090727",name:"유피에스",alias:"UNITED PARCEL SERVICE INC",exchange:"NYSE"},
  {symbol:"UNP",cik:"0000100885",name:"유니언 퍼시픽",alias:"UNION PACIFIC CORP",exchange:"NYSE"},
  {symbol:"CSX",cik:"0000277948",name:"시에스엑스",alias:"CSX CORP",exchange:"Nasdaq"},
  {symbol:"GM",cik:"0001467858",name:"제너럴 모터스",alias:"General Motors Co",exchange:"Nasdaq"},
  {symbol:"F",cik:"0000037996",name:"포드",alias:"FORD MOTOR CO",exchange:"NYSE"},
  {symbol:"RIVN",cik:"0001874178",name:"리비안",alias:"Rivian Automotive, Inc. / DE",exchange:"Nasdaq"},
  {symbol:"LCID",cik:"0001811210",name:"루시드",alias:"Lucid Group, Inc.",exchange:"Nasdaq"},
  {symbol:"NIO",cik:"0001736541",name:"니오",alias:"NIO Inc.",exchange:"NYSE"},
  {symbol:"LI",cik:"0001791706",name:"리오토",alias:"Li Auto Inc.",exchange:"Nasdaq"},
  {symbol:"XPEV",cik:"0001810997",name:"샤오펑",alias:"XPENG INC.",exchange:"NYSE"},
  {symbol:"HD",cik:"0000354950",name:"홈디포",alias:"HOME DEPOT, INC.",exchange:"NYSE"},
  {symbol:"LOW",cik:"0000060667",name:"로우스",alias:"LOWES COMPANIES INC",exchange:"NYSE"},
  {symbol:"TGT",cik:"0000027419",name:"타깃",alias:"TARGET CORP",exchange:"NYSE"},
  {symbol:"TJX",cik:"0000109198",name:"티제이엑스",alias:"TJX COMPANIES INC /DE/",exchange:"NYSE"},
  {symbol:"NKE",cik:"0000320187",name:"나이키",alias:"NIKE, Inc.",exchange:"NYSE"},
  {symbol:"LULU",cik:"0001397187",name:"룰루레몬",alias:"lululemon athletica inc.",exchange:"Nasdaq"},
  {symbol:"SBUX",cik:"0000829224",name:"스타벅스",alias:"STARBUCKS CORP",exchange:"Nasdaq"},
  {symbol:"MCD",cik:"0000063908",name:"맥도날드",alias:"MCDONALDS CORP",exchange:"NYSE"},
  {symbol:"CMG",cik:"0001058090",name:"치폴레",alias:"CHIPOTLE MEXICAN GRILL INC",exchange:"NYSE"},
  {symbol:"YUM",cik:"0001041061",name:"얌브랜즈",alias:"YUM BRANDS INC",exchange:"NYSE"},
  {symbol:"PM",cik:"0001413329",name:"필립모리스",alias:"Philip Morris International Inc.",exchange:"NYSE"},
  {symbol:"MO",cik:"0000764180",name:"알트리아",alias:"ALTRIA GROUP, INC.",exchange:"NYSE"},
  {symbol:"PG",cik:"0000080424",name:"프록터 앤드 갬블",alias:"PROCTER & GAMBLE Co",exchange:"NYSE"},
  {symbol:"CL",cik:"0000021665",name:"콜게이트 팜올리브",alias:"COLGATE PALMOLIVE CO",exchange:"NYSE"},
  {symbol:"MDLZ",cik:"0001103982",name:"몬델리즈",alias:"Mondelez International, Inc.",exchange:"Nasdaq"},
  {symbol:"T",cik:"0000732717",name:"AT&T",alias:"AT&T INC.",exchange:"NYSE"},
  {symbol:"VZ",cik:"0000732712",name:"버라이즌",alias:"VERIZON COMMUNICATIONS INC",exchange:"NYSE"},
  {symbol:"TMUS",cik:"0001283699",name:"티모바일",alias:"T-Mobile US, Inc.",exchange:"Nasdaq"},
  {symbol:"CMCSA",cik:"0001166691",name:"컴캐스트",alias:"COMCAST CORP",exchange:"Nasdaq"},
  {symbol:"AMT",cik:"0001053507",name:"아메리칸 타워",alias:"AMERICAN TOWER CORP /MA/",exchange:"NYSE"},
  {symbol:"EQIX",cik:"0001101239",name:"에퀴닉스",alias:"EQUINIX INC",exchange:"Nasdaq"},
  {symbol:"DLR",cik:"0001297996",name:"디지털 리얼티",alias:"DIGITAL REALTY TRUST, INC.",exchange:"NYSE"},
  {symbol:"PLD",cik:"0001045609",name:"프롤로지스",alias:"Prologis, Inc.",exchange:"NYSE"},
  {symbol:"O",cik:"0000726728",name:"리얼티인컴",alias:"REALTY INCOME CORP",exchange:"NYSE"},
  {symbol:"FCX",cik:"0000831259",name:"프리포트 맥모란",alias:"FREEPORT-MCMORAN INC",exchange:"NYSE"},
  {symbol:"NEM",cik:"0001164727",name:"뉴몬트",alias:"NEWMONT Corp /DE/",exchange:"NYSE"},
  {symbol:"AA",cik:"0001675149",name:"알코아",alias:"Alcoa Corp",exchange:"NYSE"},
  {symbol:"NUE",cik:"0000073309",name:"뉴코어",alias:"NUCOR CORP",exchange:"NYSE"},
  {symbol:"STLD",cik:"0001022671",name:"스틸 다이내믹스",alias:"STEEL DYNAMICS INC",exchange:"Nasdaq"},
  {symbol:"APD",cik:"0000002969",name:"에어프로덕츠",alias:"Air Products & Chemicals, Inc.",exchange:"NYSE"},
  {symbol:"LIN",cik:"0001707925",name:"린데",alias:"LINDE PLC",exchange:"Nasdaq"},
  {symbol:"SHW",cik:"0000089800",name:"셔윈윌리엄스",alias:"SHERWIN WILLIAMS CO",exchange:"NYSE"},
  {symbol:"MMM",cik:"0000066740",name:"쓰리엠",alias:"3M CO",exchange:"NYSE"}
].map(i=>({...i,asset:"stock-"+i.symbol.toLowerCase()}));
export const issuers=[...originalIssuers.map(i=>({...i,exchange:null,asset:i.symbol.toLowerCase()})),...expandedStockIssuers];
export const secCurrentForms:Record<string,string>={sec_current_8k:"8-K",sec_current_10q:"10-Q",sec_current_10k:"10-K",sec_current_6k:"6-K",sec_current_20f:"20-F",sec_current_40f:"40-F"};
// The quarterly US-GAAP contract uses domestic 10-Q / 10-K disclosures.
export const quarterlyIssuers=issuers.filter(i=>!i.exchange?!["TSM","ASML","NVO","TTE","BHP"].includes(i.symbol):["COIN","CRCL","HOOD","MSTR","MARA","RIOT","CLSK","PLTR","APP","NET","SNOW","PANW","VRT","RKLB","IONQ","OKLO","CEG","GEV","CPNG","DASH","STX","SNDK"].includes(i.symbol));
export const ownershipIssuers=issuers.filter(i=>["MSFT","AAPL","NVDA","AMD","TSLA","INTC","QCOM","AVGO","AMZN","META","MU","NFLX","COIN","HOOD","PLTR","STX"].includes(i.symbol));
export const coinNetworks = [
  {symbol:"BTC", name:"비트코인", alias:"Bitcoin", component:"89yp7y42bbb9"},
  {symbol:"ETH", name:"이더리움", alias:"Ethereum", component:"74sx880s3cnr"},
  {symbol:"SOL", name:"솔라나", alias:"Solana", component:"kbqgs5q8lgw1"},
  {symbol:"XRP", name:"엑스알피", alias:"XRP 리플", component:"bn8fhlmg058w"},
  {symbol:"BCH", name:"비트코인 캐시", alias:"Bitcoin Cash", component:"n1l9w2r01ztf"},
  {symbol:"LTC", name:"라이트코인", alias:"Litecoin", component:"xjx6dktnwps7"},
  {symbol:"AVAX", name:"아발란체", alias:"Avalanche", component:"038y8thf031v"},
  {symbol:"DOT", name:"폴카닷", alias:"Polkadot", component:"0hfx69y96cwl"},
  {symbol:"DASH", name:"대시", alias:"Dash", component:"t3rn1nybrs57"},
  {symbol:"ZEC", name:"지캐시", alias:"Zcash", component:"z61x258267m9"},
  {symbol:"STX", name:"스택스", alias:"Stacks", component:"77ygthdf3g37"},
  {symbol:"ADA", name:"카르다노", alias:"Cardano 에이다", component:"l3nzn3n0z2k2"},
  {symbol:"DOGE", name:"도지코인", alias:"Dogecoin", component:"n5zmg2x802pj"},
  {symbol:"ATOM", name:"코스모스", alias:"Cosmos Hub", component:"xbgqdnpvbbm8"},
  {symbol:"XLM", name:"스텔라", alias:"Stellar 루멘", component:"2bpp2n4h5yzp"},
  {symbol:"FIL", name:"파일코인", alias:"Filecoin", component:"3019lptffm8m"}
];
export const releaseProjects = [
  {asset:"sol", repo:"anza-xyz/agave", id:750164628},
  {asset:"dash", repo:"dashpay/dash", id:19352450},
  {asset:"zec", repo:"zcash/zcash", id:26987049},
  {asset:"stx", repo:"stacks-network/stacks-core", id:24375248},
  {asset:"ltc", repo:"litecoin-project/litecoin", id:4646198},
  {asset:"doge", repo:"dogecoin/dogecoin", id:14981376},
  {asset:"xlm", repo:"stellar/stellar-core", id:27085821},
  {asset:"ada", repo:"IntersectMBO/cardano-node", id:188299874},
  {asset:"atom", repo:"cosmos/gaia", id:179141420},
  {asset:"fil", repo:"filecoin-project/lotus", id:193681111},
  {asset:"avax", repo:"ava-labs/avalanchego", id:246387644},
  {asset:"xrp", repo:"XRPLF/rippled", id:2724167}
];
// Exchange-local identities cross-checked against Bithumb's KRW market directory.
export const bithumbNoticeAssets = [
  {symbol:"BTW",name:"비트웨이",alias:"Bitway"},{symbol:"TIA",name:"셀레스티아",alias:"Celestia"},
  {symbol:"INIT",name:"이니시아",alias:"Initia"},{symbol:"CVC",name:"시빅",alias:"Civic"},
  {symbol:"REI",name:"레이",alias:"REI Network"},{symbol:"XPLA",name:"콘엑스",alias:"CONX"},
  {symbol:"AI",name:"젠신",alias:"Gensyn"},{symbol:"BABY",name:"바빌론",alias:"Babylon"},
  {symbol:"STABLE",name:"스테이블",alias:"Stable"},{symbol:"GRAM",name:"그램",alias:"Gram"},
  {symbol:"0G",name:"제로지",alias:"0G"},{symbol:"XTZ",name:"테조스",alias:"Tezos"}
];
export const listingAssets = [
  {symbol:"KGEN",name:"케이젠",alias:"KGeN",venue:"upbit"},
  {symbol:"FLR",name:"플레어",alias:"Flare",venue:"upbit"},
  {symbol:"HAEDAL",name:"해달프로토콜",alias:"Haedal Protocol",venue:"upbit"},
  {symbol:"RPL",name:"로켓풀",alias:"Rocket Pool",venue:"upbit"},
  {symbol:"ACU",name:"아큐라스트",alias:"Acurast",venue:"upbit"},
  {symbol:"DBR",name:"디브릿지",alias:"deBridge",venue:"upbit"},
  {symbol:"ON",name:"오로치네트워크",alias:"Orochi Network",venue:"upbit"},
  {symbol:"STRK",name:"스타크넷",alias:"Starknet",venue:"upbit"},
  {symbol:"EIGEN",name:"아이겐클라우드",alias:"EigenCloud",venue:"upbit"},
  {symbol:"US",name:"탈루스",alias:"Talus",venue:"upbit"},
  {symbol:"REQ",name:"리퀘스트",alias:"Request",venue:"upbit"},
  {symbol:"MANTRA",name:"만트라",alias:"MANTRA",venue:"upbit"},
  {symbol:"SANC",name:"생텀",alias:"Sanctum",venue:"upbit"},
  {symbol:"HYPE",name:"하이퍼리퀴드",alias:"Hyperliquid",venue:"upbit"},
  {symbol:"HBD",name:"하이브달러",alias:"Hive Dollar",venue:"upbit"},
  {symbol:"PREDICT",name:"프리딕트",alias:"Predict",venue:"binance"},
  {symbol:"EPIC",name:"에픽체인",alias:"Epic Chain",venue:"binance"},
  {symbol:"QUICK",name:"퀵스왑",alias:"QuickSwap",venue:"binance"},
  {symbol:"USDP",name:"팍스달러",alias:"Pax Dollar",venue:"binance"},
  {symbol:"GAS",name:"가스",alias:"Gas",venue:"binance"},
  {symbol:"HBAR",name:"헤데라",alias:"Hedera",venue:"binance"},
  {symbol:"HIVE",name:"하이브",alias:"Hive",venue:"binance"},
  {symbol:"KSM",name:"쿠사마",alias:"Kusama",venue:"binance"},
  {symbol:"ZAMA",name:"자마",alias:"Zama",venue:"binance"}
];
export const noticeVenues:Record<string,string>={bithumb_notices:"빗썸",upbit_notices:"업비트",binance_notices:"바이낸스"};
// The exchange identity can coexist with a stock or another token using the same ticker.
export function isUpbitAsset(id:string|null|undefined):id is `upbit-${string}` {return typeof id==="string" && /^upbit-[a-z0-9]{1,12}$/.test(id);}
const binanceSymbolAlphabet=new RegExp("^[A-Z0-9\\p{Script=Han}]{1,15}$","u");
export function binanceUnderlying(name:string) {
  const normalized=name.normalize("NFKC");
  const match=/^(.+?)\s*\(bStocks\)(?: - HK \d{5})?$/.exec(normalized);
  return match?.[1].trim()||null;
}
export function binanceAssetId(symbol:string) {
  if (/^[A-Z0-9]{1,15}$/.test(symbol)) return "binance-"+symbol.toLowerCase();
  if (!binanceSymbolAlphabet.test(symbol)) return null;
  return "binance-utf8-"+Array.from(new TextEncoder().encode(symbol),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function binanceSymbol(id:string) {
  if (/^binance-[a-z0-9]{1,15}$/.test(id)) return id.slice(8).toUpperCase();
  if (!/^binance-utf8-(?:[0-9a-f]{2}){1,60}$/.test(id)) return null;
  const bytes=Uint8Array.from(id.slice(13).match(/../g)!,hex=>parseInt(hex,16));
  const symbol=new TextDecoder().decode(bytes);
  return binanceAssetId(symbol)===id?symbol:null;
}
export function isBinanceAsset(id:string|null|undefined):id is `binance-${string}` {return typeof id==="string" && binanceSymbol(id)!==null;}
export function isVenueAsset(id:string|null|undefined) {return isUpbitAsset(id) || isBinanceAsset(id);}
export function eventImportanceLabel(facts:RadarFacts,selectedIncidentAsset?:string) {
  if (facts.importance==="normal") return "보통";
  if (facts.importance!=="high") return "미확인";
  if (facts.kind!=="incident" || !selectedIncidentAsset) return "높음";
  const highAssets=facts.timeline?.at(-1)?.highAssets;
  if (!highAssets) return "미확인";
  return highAssets.includes(selectedIncidentAsset)?"높음":"보통";
}
export function eventAssetSymbol(id:string) {return (id.startsWith("stock-")?id.slice(6):isUpbitAsset(id)?id.slice(6):binanceSymbol(id)??id).toUpperCase();}
export const eventRadarAssets = [
  ...listingAssets.map(asset=>({...asset,id:asset.symbol.toLowerCase(),scope:"crypto" as const,source:noticeVenues[asset.venue+"_notices"],pool:null,market:"현물 · "+asset.symbol})),
  ...bithumbNoticeAssets.map(asset=>({...asset,id:asset.symbol.toLowerCase(),scope:"crypto" as const,source:"빗썸",pool:null,market:"빗썸 · "+asset.symbol})),
  ...coinNetworks.map(network=>{
    const id=network.symbol.toLowerCase();
    const pool=id==="btc"?"BTC.BTC":id==="eth"?"ETH.ETH":null;
    return {id, scope:"crypto" as const, alias:network.alias, symbol:network.symbol, name:network.name,
      source:id==="btc"?"Bitcoin Core":id==="eth"?"Geth":"Coinbase Status",pool,market:pool?"THORChain "+network.symbol+"/RUNE":network.symbol};
  }),
  {id:"op",scope:"crypto" as const,alias:"Optimism OP Mainnet",symbol:"OP",name:"옵티미즘",source:"Optimism Foundation",pool:null,market:"OP Mainnet"},
  {id:"arb",scope:"crypto" as const,alias:"Arbitrum One",symbol:"ARB",name:"아비트럼",source:"Arbitrum Foundation",pool:null,market:"ARB"},
  {id:"sui",scope:"crypto" as const,alias:"Sui Network",symbol:"SUI",name:"수이",source:"Sui Foundation",pool:null,market:"SUI"},
  ...issuers.map(issuer=>({id:issuer.asset,scope:"stocks" as const,alias:issuer.alias,symbol:issuer.symbol,
    name:issuer.name,source:"SEC EDGAR",pool:null,market:(issuer.exchange??"미국 상장")+" · "+issuer.symbol}))
];

export interface RadarRelease {
  id: string;
  tag: string;
  sourceUrl: string;
  publishedAt: string;
  activityAt?: string;
  firstSeenAt: string;
  sourceUpdatedAt: string;
  revision: number;
  materialChange?: string;
  hadCorrection?: boolean;
  priorWarningId?:string;
  warningLinksUnavailable?:boolean;
  warningFollowups?:{id:string;stage:string;published:string}[];
  citations?: {url:string;firstSeenAt:string}[];
  filingIndex?: {url:string;seen:string;verified:string};
  filingSeriesUnavailable?: boolean;
  filingSeries?: {original:string;period:string;accession:string;form:string;posted:string;detected:string;url:string}[];
  analysis?: {state:string; completedAt:string|null; model:string|null; result:{impact:string;basis:string;counter:string}|null}|null;
  source: string;
  assets: string[];
  facts: RadarFacts;
  change: string;
  history: { tag: string; change: string; detectedAt: string; publishedAt: string; sourceUpdatedAt: string; facts?: RadarFacts }[];
}

export interface RadarFacts {
  kind?: "release"|"advisory"|"incident"|"filing"|"factor";
  accession?:string; form?:string; fund?:string;
  vested?:string; released?:string; blockHash?:string;
  metrics?:Record<string,string>;
  listingFollowup?:{code:string;title:string;publishedAt:string;modifiedAt:string;status:"postponed"};
  noticeProduct?:"bstocks"; noticeAssets?:string[]; noticeMarkets?:Record<string,string[]>; chartQuotes?:Record<string,string>; noticeModifiedAt?:string;
  chainId?:number; tokenContract?:string; releaseIndex?:number; transferIndex?:number;
  factor?: "vesting_release"|"op_supply"|"foundation_unlock"|"exchange_notice"|"statistics"|"etp"|"vesting"|"escrow"|"circulation"|"stake"|"governance"|"monetary"|"cliff";
  documentSchedule?:boolean; documentHash?:string; documentUpdatedAt?:string;
  asOfDate?:string; committed?:string; fromMonth?:string; firstDate?:string; parts?:number;
  allocation?:string; groups?:{investors:string;team:string;advisors:string};
  genesisSupply?:string; shareBps?:number; remainingBps?:number; startDate?:string; endDate?:string;
  period?:string; amount?:string; delta?:string; effectiveAt?:string; cancelAfter?:string;
  title?:string; node?:string; tx?:string; objectId?:string; height?:string; owner?:string; destination?:string;
  messages?:string[]; conditional?:boolean; observationOnly?:boolean;
  filing?: {start:string; end:string; form:string; actual:number};
  quarter?: {start:string;end:string;values:{eps?:number;contractRevenue?:number}};
  ownership?: {transactions:{date:string;code:"P"|"S";shares:string}[];planned:boolean};
  disclosure?: {form:string;issuer:string; accession:string; items:string[]};
  status?: string;
  severity?: string;
  importance?: "normal"|"high";
  cve?: string;
  dateOnly?: boolean;
  evidence?: string[];
  timeline?: {id:string;status:string;at:string;updated:string;assets:string[];highAssets?:string[];severity:string}[];
}

export interface PoolWindow {
  start: string;
  end: string;
  fetchedAt: string;
  runePerAsset: string;
  nativeVolumeRune: string;
  changePercent: number | null;
}

export interface EventRadarFeed {
  marketIdentityPending?:boolean;
  selectedAsset?: string;
  trace?: import("./eventPriceTrace").EventTrace|null;
  traceFailed?: boolean;
  spotHistory?: import("./eventSpotHistory").SpotHistory|null;
  spotHistoryFailed?:boolean;
  equityDaily?:import("./eventEquityDaily").EquityDailyChart|null;
  equityDailyFailed?:boolean;
  releases: RadarRelease[];
  window: PoolWindow | null;
  analysisEnabled?: boolean;
  funding?: {ticker:string;rate:string;height:string;at:string;observed:string}|null;
  positioning?: {date:string; observed:string; contracts:number; change:number|null}|null;
  sources: { id: string; lastSuccess: string | null; lastAttempt: string | null; minutes:number; historyGap?:boolean; ok: boolean }[];
}

export function eventRadarEnabled() {
  try {
    const endpoint = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    if (process.env.EVENT_RADAR_MODE==="published") return endpoint.protocol==="https:" && !!eventRadarSourceIds().length;
    if (process.env.EVENT_RADAR_MODE !== "local" || process.env.VERCEL) return false;
    return ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname) &&
      ["http:", "https:"].includes(endpoint.protocol);
  } catch { return false; }
}

export const supplySources:Record<string,string>={baby_unlocks:"baby",tia_unlocks:"tia",op_foundation_supply:"op"};
export const supplyCalendarSources=["baby_unlocks","tia_unlocks","op_foundation_supply","arb_vesting_releases","arb_vesting","xrp_escrows","sui_supply","avax_stake","tokenomist_cliffs"];
export const factorSources:Record<string,string>={baby_unlocks:"Babylon 공식 문서",tia_unlocks:"Celestia 공식 문서",op_foundation_supply:"Optimism Foundation",upbit_notices:"업비트 공식 공지",binance_notices:"바이낸스 공식 공지",bithumb_notices:"빗썸 공식 공지",bls_macro:"미국 노동통계국",filings_etp_ibit:"SEC · 비트코인 IBIT",filings_etp_etha:"SEC · 이더리움 ETHA",arb_vesting_releases:"Arbitrum One · 재단 지급",arb_vesting:"Arbitrum One · 재단 베스팅",xrp_escrows:"XRPL · Ripple 에스크로",sui_supply:"Sui Foundation",avax_stake:"Avalanche P-Chain",atom_gov:"Cosmos Hub",fed_monetary:"미국 연방준비제도",tokenomist_cliffs:"Tokenomist"};
export const allEventSources=[...Object.keys(secCurrentForms),"binance_directory","upbit_directory",...Object.keys(factorSources),...ownershipIssuers.map(i=>"ownership_"+i.asset),...quarterlyIssuers.map(i=>"earnings_"+i.asset),...issuers.map(i=>"filings_"+i.asset),...releaseProjects.map(p=>"project_"+p.asset),"bitcoin_core","geth_releases","bitcoin_security","geth_security","coinbase_status","midgard_btc","midgard_eth","cftc_tff","midgard_actions","sec_nvda","geth_citations","dydx_funding","bitcoin_chain","xstocks_nvda"];
export function radarPriceAllowed(venue:string,use:"storage"|"display",env:NodeJS.ProcessEnv=process.env) {
  if (env.EVENT_RADAR_MODE==="local" && !env.VERCEL) return true;
  if (env.EVENT_RADAR_MODE!=="published") return false;
  const approved=use==="storage"?env.EVENT_RADAR_PRICE_STORAGE_VENUES:env.EVENT_RADAR_PRICE_DISPLAY_VENUES;
  return (approved??"").split(",").some(value=>value.trim()===venue);
}

export function eventRadarSourceIds(env:NodeJS.ProcessEnv=process.env) {
  const available=allEventSources.filter(id=>{
    if (Object.hasOwn(supplySources,id)) return env.EVENT_RADAR_MODE==="local" && !env.VERCEL || env.EVENT_RADAR_FOUNDATION_SUPPLY_DISPLAY_RIGHTS==="enabled";
    if (id==="upbit_directory" || id==="binance_directory" || Object.hasOwn(noticeVenues,id)) return env.EVENT_RADAR_MODE==="local" && !env.VERCEL || env["EVENT_RADAR_"+id.split("_")[0].toUpperCase()+"_DISPLAY_RIGHTS"]==="enabled";
    if (id==="xstocks_nvda") return env.EVENT_RADAR_XSTOCKS_LICENSED==="enabled";
    if (id==="tokenomist_cliffs") return !!env.EVENT_RADAR_TOKENOMIST_KEY && env.EVENT_RADAR_TOKENOMIST_LICENSED==="enabled";
    if (id==="arb_vesting_releases") return env.EVENT_RADAR_MODE==="local" && !env.VERCEL || !!env.EVENT_RADAR_ARBITRUM_RPC_URL;
    if (id==="xrp_escrows") return env.EVENT_RADAR_MODE==="local" || !!env.EVENT_RADAR_XRPL_RPC_URL;
    return true;
  });
  if (env.EVENT_RADAR_MODE==="local" && !env.VERCEL) return available;
  if (env.EVENT_RADAR_MODE!=="published") return [];
  const allowed=(env.EVENT_RADAR_PUBLIC_SOURCES??"").split(",").map(id=>id.trim());
  return available.filter(id=>allowed.includes(id));
}
