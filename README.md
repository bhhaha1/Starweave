# 별결 (Starweave)

휴대폰을 하늘에 비추면 카메라 화면 위에 별·행성·별자리 이름이 겹쳐 나오는 아이폰 앱입니다.
이름, 화면 디자인, 아이콘, 코드는 모두 새로 만들었고, 다른 별자리 앱의 코드나 그림은 쓰지 않았습니다.

## 기능

- **AR 모드**: CoreMotion 자세값(진북 기준)으로 휴대폰이 향한 하늘을 계산해 카메라 화면에 겹쳐 그림
- 6등급까지 별 약 5,000개(밝기·색 반영), 별 이름(한국어 우선), 88개 별자리 선과 이름
- 태양·달(위상 모양 포함)·수성~해왕성 위치 계산
- 탭하면 정보 카드(고도·방위·등급·거리·별자리), **찾아가기**를 누르면 화면 가장자리 화살표가 방향을 안내
- 검색(별·행성·별자리, 한글/영문), 시간 여행(±24시간), 밤눈 보호용 붉은 화면
- 나침반 오차 보정: AR 중 화면을 옆으로 끌어 하늘을 맞출 수 있음
- 센서가 없을 때(시뮬레이터 등)나 AR을 끄면 손가락으로 끌어 둘러보고 두 손가락으로 확대

## 빌드

1. Mac에서 **Xcode 16 이상**으로 `Starweave.xcodeproj`를 엽니다.
   (Xcode 15 이하라면 `brew install xcodegen && xcodegen`으로 `project.yml`에서 프로젝트를 다시 만드세요.)
2. Signing & Capabilities에서 본인 팀을 고르고, Bundle Identifier(`com.example.starweave`)를 본인 것으로 바꿉니다.
3. 실제 아이폰에 설치해 밤하늘에 비춰 봅니다. 시뮬레이터에서는 카메라·자세 센서가 없어 손으로 둘러보기 모드로 실행됩니다.

최소 iOS 17, 세로 화면 전용입니다.

## 구조

```
Starweave/
  App/          앱 진입점, 화면 상태(AppState), 색·디자인(Theme)
  Astronomy/    시간·좌표 변환(AstroMath), 태양계 천체(SolarSystem), 하늘 모델(SkyModel)
  Catalog/      별·별자리 데이터 불러오기
  Sensors/      자세 센서, 위치, 카메라(시야각으로 화면 배율 맞춤)
  Views/        하늘 그리기(SkyRenderer), 메인 화면, 정보·검색·설정 시트
  Resources/    stars.json, constellations.json (tools/build_catalog.py로 생성)
tools/
  build_catalog.py     ThirdPartyData → 앱용 JSON 변환
  verify_astronomy.py  천문 계산을 파이썬으로 옮겨 astropy와 비교
  make_icon.py         앱 아이콘 그리기
```

### 좌표 처리 요약

별 목록의 J2000 적도좌표 → 세차 보정(IAU 1976) → 지방항성시·위도로 지평좌표(북·서·천정) → 대기 굴절 보정 → CoreMotion
자세 행렬로 기기 좌표 → 카메라 시야각에서 구한 초점거리로 핀홀 투영. 지평 좌표계를 CoreMotion의 `.xTrueNorthZVertical`
기준 좌표계(x=진북, z=천정)와 같게 잡아 행렬 하나로 바로 넘어가도록 했습니다.

## 정확도

`python3 tools/verify_astronomy.py`(astropy 필요)로 서울·시드니·런던에서 2026~2030년 몇 시점을 비교한 결과,
계산 오차는 별 0.01° 이하, 행성 0.07° 이하, 달 0.1° 정도입니다. 실제 화면에서의 오차는 이보다 휴대폰 나침반 오차(보통 수 도)가
훨씬 크므로, 화면이 어긋나 보이면 8자 보정이나 화면 끌기 보정을 쓰세요. 행성 궤도요소는 1800~2050년 범위용입니다.

## 데이터 출처와 라이선스

- 별 위치·밝기·색지수: **Hipparcos 목록** (ESA 1997, ESA SP-1200), 6등급까지
- 위 별 데이터의 정리본, 별 이름(한국어 포함), 별자리 선, 별자리 이름: **d3-celestial** © 2015 Olaf Frohn,
  BSD 3-Clause 라이선스 — 원본과 라이선스 전문은 `ThirdPartyData/`에 있습니다.
  앱을 배포할 때는 라이선스 조항에 따라 이 저작권 고지를 앱 안(설정 화면의 '데이터 출처')이나 문서에 함께 넣어야 합니다.
- 행성: E. M. Standish, *Keplerian Elements for Approximate Positions of the Major Planets* (JPL)
- 달: *Astronomical Almanac*의 저정밀 달 위치식

## 아직 확인하지 못한 것

이 코드는 Mac이 없는 환경에서 작성되어 **Xcode로 컴파일하거나 실제 기기에서 실행해 보지 못했습니다.**
처음 빌드할 때 사소한 컴파일 오류가 나올 수 있고, 특히 다음은 실제 기기에서 확인이 필요합니다.

- 카메라 화면과 별 위치의 배율·정렬(`CameraController.focalLength`)
- 휴대폰을 기울였을 때 겹침 방향(`OrientationController`의 행렬 방향)
- 5,000개 별을 매 프레임 그리는 성능

앱 이름 '별결/Starweave'는 새로 지은 것이지만 상표 검색은 하지 않았으니, 출시 전에 App Store와 상표 데이터베이스에서 겹치는 이름이 있는지 확인하세요.
