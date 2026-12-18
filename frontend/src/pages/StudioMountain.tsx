/** A small expedition print drawn for the workspace. Decorative; never encodes student performance. */
export default function StudioMountain(){
  return <svg className="studio-mountain" viewBox="0 0 420 166" aria-hidden="true" preserveAspectRatio="xMaxYMax slice">
    <defs>
      <pattern id="studio-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#CCE5CF" opacity=".14" strokeWidth=".8"/></pattern>
      <linearGradient id="studio-fog" x1="0" x2="1" y1="0" y2="0"><stop stopColor="#174A3C"/><stop offset=".37" stopColor="#174A3C" stopOpacity=".08"/><stop offset="1" stopColor="#174A3C" stopOpacity="0"/></linearGradient>
    </defs>
    <path d="M0 0H420V166H0z" fill="url(#studio-grid)"/>
    <circle cx="319" cy="57" r="25" fill="#F9C995"/><circle cx="319" cy="57" r="32" fill="none" stroke="#F9C995" strokeDasharray="1 5" opacity=".65"/>
    <path d="m20 159 84-80 20 18 42-49 57 59 35-27 79-49 83 63v72H20" fill="#659B84"/>
    <path d="m110 141 77-86 36 52 42-29 36 39 36-86 83 63v72H110" fill="#38785F"/>
    <path d="m109 166 62-35 77-99 31 44 31 18 22 32 41-17 47 28v29" fill="#98BCA3"/>
    <path d="m248 32 31 44 31 18 22 32-52-28-14-20-13 9-16-22-21 22z" fill="#F2EBD8"/>
    <path d="m245 38-15 58-19 18-21 40-28 12h-53l62-35z" fill="#74A38B"/>
    <path d="m0 153 66-26 46 12 35-14 40 14 28-8 39 16 43-8 54 3 48-15 21 5v34H0" fill="#245C49"/>
    <path d="M89 166c29-20 89-10 108-23s-2-19 9-31 16-6 22-18 2-17 13-27" fill="none" stroke="#F1BC76" strokeWidth="2" strokeDasharray="3 5" strokeLinecap="round"/>
    <circle cx="241" cy="67" r="3" fill="#F4B36B" stroke="#234F40"/>
    <path d="M0 0H420V166H0z" fill="url(#studio-fog)"/>
  </svg>
}
