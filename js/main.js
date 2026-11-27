const FALLBACK_COORDS = {
  lat: 37.5665,
  lng: 126.9780,
};

/**
 * 실시간 브라우저 위치(위도, 경도)를 가져오는 내부 헬퍼 함수
 * 타임아웃(코드 3) 방지를 위해 고속 측위 + 충분한 대기 시간 + 최근 캐시 허용 적용
 */
function getCurrentCoords() {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("브라우저가 위치 정보를 지원하지 않습니다."));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          isFallback: false,
        });
      },
      (err) => {
        reject(err);
      },
      {
        enableHighAccuracy: false, // 데스크톱/브라우저 환경에서 타임아웃 방지
        timeout: 20000,            // 20초까지 대기
        maximumAge: 60000,         // 1분 이내 기존 위치 정보 재사용 허용
      }
    );
  });
}

/**
 * 실시간 위치 기반으로 8개 날씨/해양 변수를 조회해 반환하는 메인 함수
 * 위치 타임아웃 시 기본 좌표(서울)로 대체해 날씨 데이터를 반환
 */
async function getWeatherByCurrentLocation() {
  let coords;

  try {
    coords = await getCurrentCoords();
  } catch (geoError) {
    // 코드 3(TIMEOUT)인 경우 기본 좌표로 대체해 앱 흐름 유지
    if (geoError && geoError.code === 3) {
      console.warn("위치 조회 시간 초과(코드 3)로 기본 좌표(서울)로 대체 조회합니다.");
      coords = { ...FALLBACK_COORDS, isFallback: true };
    } else {
      throw new Error(`위치 조회 실패 (코드 ${geoError?.code ?? "unknown"}): ${geoError?.message ?? "알 수 없는 오류"}`);
    }
  }

  const forecastQuery = new URLSearchParams({
    latitude: String(coords.lat),
    longitude: String(coords.lng),
    current: [
      "temperature_2m",       // 기온 (°C)
      "relative_humidity_2m", // 습도 (%)
      "precipitation",        // 강수량 (mm)
      "surface_pressure",     // 기압 (hPa)
      "snow_depth",           // 적설량 (m)
      "visibility",           // 가시거리 (m)
      "uv_index",             // UV 지수
    ].join(","),
    timezone: "auto",
  });

  const marineQuery = new URLSearchParams({
    latitude: String(coords.lat),
    longitude: String(coords.lng),
    current: "wave_height", // 파도높이 (m)
    timezone: "auto",
  });

  const [forecastRes, marineRes] = await Promise.all([
    fetch(`https://api.open-meteo.com/v1/forecast?${forecastQuery.toString()}`),
    fetch(`https://marine-api.open-meteo.com/v1/marine?${marineQuery.toString()}`).catch(() => null),
  ]);

  if (!forecastRes.ok) {
    throw new Error(`날씨 API 응답 오류 (${forecastRes.status})`);
  }

  const forecastJson = await forecastRes.json();
  const marineJson = marineRes && marineRes.ok ? await marineRes.json() : null;

  const f = forecastJson.current || {};
  const m = marineJson?.current || {};

  return {
    updatedAt: f.time ?? null,
    isFallbackLocation: coords.isFallback,
    temperature: f.temperature_2m ?? null,          // 기온 (°C)
    humidity: f.relative_humidity_2m ?? null,     // 습도 (%)
    precipitation: f.precipitation ?? null,         // 강수량 (mm)
    pressure: f.surface_pressure ?? null,           // 기압 (hPa)
    snowDepth: f.snow_depth ?? null,                // 적설량 (m)
    visibilityKm:
      typeof f.visibility === "number" ? Number((f.visibility / 1000).toFixed(2)) : null, // 가시거리 (km)
    uvIndex: f.uv_index ?? null,                    // UV 지수
    waveHeight: m.wave_height ?? null,              // 파도높이 (m, 내륙은 null 가능)
  };
}

/**
 * 받아온 날씨 데이터를 HTML 화면 요소에 렌더링하는 함수
 */
function renderWeatherUI(data) {
  const badgeEl = document.getElementById("location-badge");
  const timeEl = document.getElementById("updated-time");
  const statusEl = document.getElementById("status-message");

  if (badgeEl) {
    if (data.isFallbackLocation) {
      badgeEl.textContent = "기본 위치 (서울)";
      badgeEl.classList.add("fallback");
    } else {
      badgeEl.textContent = "현재 내 위치 기준";
      badgeEl.classList.remove("fallback");
    }
  }

  if (timeEl) {
    timeEl.textContent = data.updatedAt
      ? `기준 시각: ${String(data.updatedAt).replace("T", " ")}`
      : "기준 시각 정보 없음";
  }

  const formatVal = (val, unit) =>
    val !== null && val !== undefined ? `${val}${unit}` : "-";

  const tempEl = document.getElementById("temperature");
  if (tempEl) {
    tempEl.textContent =
      data.temperature !== null && data.temperature !== undefined ? data.temperature : "--";
  }

  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };

  setText("humidity", formatVal(data.humidity, "%"));
  setText("precipitation", formatVal(data.precipitation, " mm"));
  setText("pressure", formatVal(data.pressure, " hPa"));
  setText("snowDepth", formatVal(data.snowDepth, " m"));
  setText("visibilityKm", formatVal(data.visibilityKm, " km"));
  setText("uvIndex", formatVal(data.uvIndex, ""));
  setText(
    "waveHeight",
    data.waveHeight !== null && data.waveHeight !== undefined
      ? `${data.waveHeight} m`
      : "해안 외 지역 (데이터 없음)"
  );

  if (statusEl) {
    statusEl.textContent = "실시간 기상 및 해양 정보가 업데이트되었습니다.";
  }
}

/**
 * 콘솔 확인 + 화면 렌더링 + 새로고침 버튼 연동
 */
async function updateWeatherApp() {
  const statusEl = document.getElementById("status-message");
  const refreshBtn = document.getElementById("refresh-btn");

  try {
    if (refreshBtn) refreshBtn.disabled = true;
    if (statusEl) statusEl.textContent = "날씨 데이터를 불러오는 중입니다...";

    const data = await getWeatherByCurrentLocation();

    console.log("날씨 앱 응답 데이터:", data);
    console.table({
      기온_C: data.temperature,
      습도_percent: data.humidity,
      강수량_mm: data.precipitation,
      기압_hPa: data.pressure,
      적설량_m: data.snowDepth,
      가시거리_km: data.visibilityKm,
      UV지수: data.uvIndex,
      파도높이_m: data.waveHeight,
    });

    renderWeatherUI(data);
  } catch (error) {
    if (statusEl) statusEl.textContent = `오류: ${error.message}`;
    console.error("날씨 데이터 요청 실패:", error.message);
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

const refreshBtn = document.getElementById("refresh-btn");
if (refreshBtn) {
  refreshBtn.addEventListener("click", updateWeatherApp);
}

updateWeatherApp();