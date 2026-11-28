import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@deadlock-mods/ui/components/select";
import { useId } from "react";
import { useTranslation } from "react-i18next";

type Option = { value: string; label: string };

export function PitSelect({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const { t } = useTranslation();
  return (
    <div className='pit-select-field'>
      <label htmlFor={id}>{label}</label>
      <Select
        disabled={disabled || options.length === 0}
        onValueChange={onChange}
        value={value}>
        <SelectTrigger className='pit-select-trigger' id={id}>
          <SelectValue placeholder={t("pit.unavailable")} />
        </SelectTrigger>
        <SelectContent className='pit-select-menu' sideOffset={4}>
          {options.map((option) => (
            <SelectItem
              className='pit-select-item'
              key={option.value}
              value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
