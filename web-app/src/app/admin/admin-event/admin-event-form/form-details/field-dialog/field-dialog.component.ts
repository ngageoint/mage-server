import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
    MatDialogRef,
    MAT_DIALOG_DATA,
    MatDialogModule
} from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ErrorStateMatcher } from '@angular/material/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTooltipModule } from '@angular/material/tooltip';
import { A11yModule } from '@angular/cdk/a11y';
import { Field } from '../../../helpers/observation-feed-helper';

export interface FieldDialogData {
    fieldTypes: { name: string; title: string }[];
    attachmentAllowedTypes: { name: string; title: string }[];
    isMemberField?: boolean;
    editMode?: boolean;
    existingField?: Field;
    existingFields?: Field[];
}

export interface FieldResult {
    title: string;
    type: string;
    required: boolean;
    multiselect?: boolean;
    choices?: any[];
    value?: any;
    min?: number;
    max?: number;
    maxRecent?: number;
    allowedAttachmentTypes?: string[];
}

@Component({
    selector: 'mage-field-dialog',
    templateUrl: './field-dialog.component.html',
    styleUrls: ['./field-dialog.component.scss'],
    imports: [
        FormsModule,
        MatDialogModule,
        MatButtonModule,
        MatIconModule,
        MatFormFieldModule,
        MatInputModule,
        MatSelectModule,
        MatCheckboxModule,
        MatTooltipModule,
        A11yModule
    ]
})
export class FieldDialogComponent {
    private readonly dialogRef = inject(MatDialogRef<FieldDialogComponent>);
    readonly data = inject<FieldDialogData>(MAT_DIALOG_DATA);

    field: Field;
    newOptionTitle = '';
    isEditMode = false;

    // show the error right away, since changing the maximum can make an untouched default too long
    readonly defaultErrorMatcher: ErrorStateMatcher = { isErrorState: () => this.isDefaultTooLong() };

    constructor() {
        this.isEditMode = this.data.editMode || false;

        if (this.isEditMode && this.data.existingField) {
            this.field = JSON.parse(JSON.stringify(this.data.existingField));
            const originalType = this.field.type;

            if (this.data.isMemberField) {
                const wasMultiselect = originalType === 'multiselectdropdown' || !!this.field.multiselect;
                this.field.type = 'userDropdown';
                this.field.multiselect = wasMultiselect;
            } else if (originalType === 'multiselectdropdown') {
                this.field.type = 'dropdown';
                this.field.multiselect = true;
            } else if (originalType === 'multiSelectUserDropdown') {
                this.field.type = 'userDropdown';
                this.field.multiselect = true;
            }
        } else {
            this.field = this.newField(
                this.data.fieldTypes && this.data.fieldTypes.length > 0 ? this.data.fieldTypes[0].name : 'textfield'
            );
        }

        if (this.field.type === 'attachment') {
            if (!this.field.allowedAttachmentTypes) {
                this.field.allowedAttachmentTypes = [];
            }
        }
    }

    /**
     * Start over with only the title, because the other settings can mean something else for
     * the new type, e.g. `min` is a value for numbers but a length for text.
     */
    onFieldTypeChange(newType: string): void {
        this.field = this.newField(newType, this.field.title);
        this.newOptionTitle = '';
    }

    private newField(type: string, title = ''): Field {
        return {
            type,
            title,
            required: false,
            multiselect: false,
            choices: [],
            ...(type === 'attachment' ? { allowedAttachmentTypes: [] } : {})
        };
    }

    onCancel(): void {
        this.dialogRef.close();
    }

    isFieldNameDuplicate(): boolean {
        if (!this.field.title || !this.data.existingFields) {
            return false;
        }

        return this.data.existingFields.some(f => {
            if (this.isEditMode && f.id === this.data.existingField?.id) {
                return false;
            }
            return f.title === this.field.title;
        });
    }

    canSave(): boolean {
        if (!this.field.title) {
            return false;
        }
        if (this.isFieldNameDuplicate()) {
            return false;
        }
        if (this.isTextType() && (!this.isMaxLengthValid() || this.isDefaultTooLong())) {
            return false;
        }
        return true;
    }

    isTextType(): boolean {
        return this.field.type === 'textfield' || this.field.type === 'textarea';
    }

    isDefaultTooLong(): boolean {
        const { max, value } = this.field;
        return this.isTextType() && max != null && typeof value === 'string' && value.trim().length > max;
    }

    private isMaxLengthValid(): boolean {
        const max = this.field.max;
        return max == null || (Number.isInteger(max) && max >= 1);
    }

    hasNoAttachmentTypes(): boolean {
        return this.field.type === 'attachment' &&
            (!this.field.allowedAttachmentTypes || this.field.allowedAttachmentTypes.length === 0);
    }

    onSave(): void {
        if (this.canSave()) {
            this.dialogRef.close(this.field);
        }
    }

    showAddOptions(): boolean {
        return this.field.type === 'radio' || this.field.type === 'dropdown';
    }

    addOption(optionTitle: string): void {
        if (!optionTitle || !optionTitle.trim()) {
            return;
        }

        if (!this.field.choices) {
            this.field.choices = [];
        }

        const maxChoiceId = this.field.choices.length > 0
            ? Math.max(...this.field.choices.map(c => c.id || 0))
            : 0;
        const choiceId = maxChoiceId + 1;

        this.field.choices.push({
            id: choiceId,
            title: optionTitle,
            value: this.field.choices.length
        });

        this.newOptionTitle = '';
    }

    deleteOption(option: any): void {
        if (!this.field.choices) return;

        const index = this.field.choices.findIndex(c => c.id === option.id);
        if (index !== -1) {
            const [removed] = this.field.choices.splice(index, 1);
            if (this.field.multiselect) {
                this.field.value = this.field.value?.filter((v: string) => v !== removed.title);
            } else if (this.field.value === removed.title) {
                this.field.value = null;
            }
        }
    }

    moveOptionUp(option: any): void {
        if (!this.field.choices) return;

        const index = this.field.choices.findIndex(c => c.id === option.id);
        if (index > 0) {
            const temp = this.field.choices[index];
            this.field.choices[index] = this.field.choices[index - 1];
            this.field.choices[index - 1] = temp;
            this.field.choices.forEach((choice, idx) => choice.value = idx);
        }
    }

    moveOptionDown(option: any): void {
        if (!this.field.choices) return;

        const index = this.field.choices.findIndex(c => c.id === option.id);
        if (index < this.field.choices.length - 1 && index !== -1) {
            const temp = this.field.choices[index];
            this.field.choices[index] = this.field.choices[index + 1];
            this.field.choices[index + 1] = temp;
            this.field.choices.forEach((choice, idx) => choice.value = idx);
        }
    }

    sortOptionsAlphabetically(): void {
        if (!this.field.choices) return;

        this.field.choices.sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base', numeric: true }));
        this.field.choices.forEach((choice, idx) => choice.value = idx);
    }

    isAttachmentTypeSelected(typeName: string): boolean {
        return this.field.allowedAttachmentTypes?.includes(typeName) || false;
    }

    toggleAttachmentType(typeName: string, checked: boolean): void {
        if (!this.field.allowedAttachmentTypes) {
            this.field.allowedAttachmentTypes = [];
        }

        if (checked) {
            if (!this.field.allowedAttachmentTypes.includes(typeName)) {
                this.field.allowedAttachmentTypes.push(typeName);
            }
        } else {
            this.field.allowedAttachmentTypes = this.field.allowedAttachmentTypes.filter(t => t !== typeName);
        }
    }

    toggleDefaultValue(choiceTitle: string, checked: boolean): void {
        if (!Array.isArray(this.field.value)) {
            this.field.value = [];
        }

        if (checked) {
            if (!this.field.value.includes(choiceTitle)) {
                this.field.value.push(choiceTitle);
            }
        } else {
            this.field.value = this.field.value.filter((v: string) => v !== choiceTitle);
        }
    }
}
