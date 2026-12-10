import { Select } from 'antd';
import type { Row } from '../api';
import { servicesByGroup } from '../data';
import { useLoad } from '../hooks';
import { t } from '../i18n';

/** Selector de servicio de un grupo (Database, File...). Elige el primero si no hay ninguno elegido. */
export default function ServicePicker({ groups, value, onChange, width = 240 }: { groups: string[]; value?: string; onChange: (name: string, svc: Row) => void; width?: number }) {
  const list = useLoad(async () => {
    const l = await servicesByGroup(...groups);
    if (!value && l[0]) onChange(l[0].name, l[0]);
    return l;
  }, [groups.join(',')]);
  return (
    <Select loading={list.loading} value={value} style={{ width }} placeholder={t("Servicio")} showSearch
      onChange={(v) => { const s = (list.data ?? []).find((x) => x.name === v); if (s) onChange(v, s); }}
      options={(list.data ?? []).map((s) => ({ value: s.name, label: `${s.label || s.name} (${s.name})` }))} />
  );
}
